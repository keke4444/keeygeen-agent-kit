"""Autonomous solving loop: planner -> tool -> observation -> replan.

This loop is intentionally small and conservative.  It turns the existing
ToolRegistry/Blackboard/ReactLoop pieces into a real continuation path after
rule-based agents fail, without replacing the current solvers yet.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
import json
import re
import time
import hashlib
import os

from ..blackboard import Blackboard
from .investigation import InvestigationState
from ..react.loop import ReactLoop
from ..review import validate_flag_candidate
from ..memory.step_memory import StepMemory
from ..llm.vision import VisionReader, _LLM_FAILURE_PREFIXES
from ..tools.image_ops import ocr_image as _ocr_image
from ..tools.image_ops import verify_zero_eight as _verify_zero_eight
from jinja2 import Environment, FileSystemLoader
import yaml


FLAG_RE = re.compile(r'[A-Za-z0-9_]+\{[^}\r\n]{2,200}\}')
VALID_ACTIONS = {'tool', 'flag', 'stop', 'done', 'llm_unavailable', 'planner_error'}


class AutonomousSolveLoop:
    """Shared autonomous loop used by PMAgent as a persistent fallback.

    The loop gives the LLM the current challenge, blackboard context, available
    shared tools and previous observations.  The LLM must choose exactly one
    next action as JSON; the loop executes it via ToolRegistry, records the
    observation, and asks again until it finds a reviewed flag or exhausts the
    step budget.
    """

    def __init__(
        self,
        *,
        llm,
        work_dir: Path,
        challenge: dict[str, Any],
        recon: dict[str, Any] | None,
        tool_registry,
        board: Blackboard,
        max_steps: int = 12,
        progress_callback=None,
        vision_llm=None,
    ):
        self.llm = llm
        self.work_dir = Path(work_dir)
        self.challenge = challenge
        self.recon = recon or {}
        self.tool_registry = tool_registry
        self.board = board
        # 跨层共享推理状态（假设/证据/已排除）：与前几层共用同一黑板做持久后端。
        self.investigation = InvestigationState(board)
        self.max_steps = max_steps
        # 步数预算自适应：复杂题（远程靶机/多附件）和已制定计划时可动态追加步数。
        # _budget_extra 由 make_plan 和复杂度因子叠加；主循环用 max_steps + _budget_extra，
        # 但封顶 _budget_ceiling，避免失控空转。
        self._budget_extra = 0
        self._budget_ceiling = max(max_steps, 50)
        # 复杂度因子：远程靶机题或附件多的题，单轮预算先抬 ceiling，避免浅尝辄止。
        challenge_text = json.dumps(self.challenge, ensure_ascii=False)
        is_remote = bool(re.search(r'https?://|:\d{2,5}\b', challenge_text + json.dumps(self.recon or {}, ensure_ascii=False)))
        if is_remote:
            self._budget_ceiling = max(self._budget_ceiling, 80)
        self.progress_callback = progress_callback
        self.context: dict[str, Any] = {}
        self.react = ReactLoop()
        self.steps_run: list[dict[str, Any]] = []
        self.failed_attempts: dict[str, int] = {}  # 失败尝试计数，避免重复
        # 失败状态机：按 (工具, 失败类别) 计数，连续同类失败升级策略（换工具/查技能/终止），
        # 让工具报错/缺依赖/空输出成为可决策事件，而不是被 LLM 当自然语言忽略后重复同一策略。
        self._fail_cat_counts: dict[str, int] = {}
        self._unavailable_subtools: dict[str, str] = {}
        self._invalid_steps = 0  # 连续缺 tool/坏 schema 计数，>=2 硬停避免空转

        # 断点续跑：读上一轮失败尝试的成果包（web 层失败/重试时打包写入）
        self.prior_attempt: dict[str, Any] = {}
        try:
            pp = Path(self.work_dir) / 'prior_attempt.json'
            if pp.exists():
                self.prior_attempt = json.loads(pp.read_text(encoding='utf-8')) or {}
        except Exception:
            self.prior_attempt = {}
        # 用上一轮已排除的死路预置失败计数：同类工具本轮再失败一次即达升级阈值，
        # 让“跨轮失败经验”生效——复杂题多轮预算下不再重犯上一轮已证无效的策略。
        for ex in (self.prior_attempt.get('excluded_approaches') or []):
            if isinstance(ex, dict) and ex.get('tool'):
                cat_key = f"{ex.get('tool')}:{ex.get('category')}"
                self._fail_cat_counts[cat_key] = max(1, int(ex.get('count') or 1))

        # Scratchpad（自维护任务状态）：Agent 用 update_task_state 工具自己写、
        # 每步全文注入。记忆不靠系统重建的摘要（StepMemory 8 步就压缩），
        # 靠 Agent 维护的持久状态——治上下文退化的本（llama-pwn step20 忘了解压）。
        # 文件跨轮持久（不归档），断点续跑时下一轮直接接管。
        self._task_state_path = Path(self.work_dir) / 'task_state.md'
        # 长输出落盘目录：工具输出超阈值时写入 outputs/，只把摘要+路径回喂 LLM，
        # 需要全文用 read_output_file 读取。借鉴承影"长输出落盘只回摘要"：
        # 上下文让给策略，不吞整段原始输出。
        self._output_dir = Path(self.work_dir) / 'outputs'
        self._output_dir.mkdir(parents=True, exist_ok=True)
        self._spill_threshold = 6000  # 字符数：超过则落盘

        self.memory = StepMemory()
        self._guidance_offset = 0
        self.vision_llm = vision_llm
        self._vision_reader = VisionReader(vision_llm) if vision_llm is not None else None
        self._pending_images: list[str] = []             # 待交给视觉/模型的图片路径（上限 3）
        self._transcribed_paths: set[str] = set()         # 已转录图片，避免重复 OCR/视觉调用
        self._flag_sightings: dict[str, set[int]] = {}   # 可疑 flag -> 读到的 step 集合
        self._flag_verified = False                       # 是否经确认（提交软闸门）
        # 最终 flag 的来源（planner=模型自报 / analyzer=分析步自报 / tool_output=工具回显）。
        # 来源决定 propose_candidate 是否走"必须能在本轮工具证据里找到"的防注入校验：
        # 模型自报的 flag 若不在本轮证据里，会被判 injected —— 假 flag 的直接防线。
        self._flag_origin = ''
        self._ledger_status = ''                          # 台账推导出的 solve_status
        self._ledger_reject = ''                          # 台账拒绝原因（如 injected）
        self._last_obs_source = 'text'                    # 当前观察来源：text/vision/ocr
        self._current_step = 0
        self._banned_tools: set[str] = set()              # stalled 后临时禁用一轮的工具
        # 计划推进告警（"仅因工具名相同被推定完成"的假进展）：持久若干步，
        # 直到模型修订计划为止。只在当步出现一次的话，模型下一步就看不到它了。
        self._plan_warn = ''
        self._plan_warn_ttl = 0

        # 加载 BUUCTF 风格 prompt 模板
        _prompt_path = Path(__file__).resolve().parent.parent / 'prompts' / 'solve_prompt.yaml'
        if _prompt_path.exists():
            with open(_prompt_path, 'r', encoding='utf-8') as _f:
                self.prompts = yaml.safe_load(_f) or {}
        else:
            self.prompts = {}
        self.prompt_env = Environment(loader=FileSystemLoader(str(_prompt_path.parent if _prompt_path.exists() else '.')))

    def _load_task_state(self) -> str:
        """读 Scratchpad 内容（不存在返回空串）。"""
        try:
            if self._task_state_path.exists():
                return self._task_state_path.read_text(encoding='utf-8').strip()
        except Exception:
            pass
        return ''

    def _update_task_state(self, args: dict[str, Any]) -> dict[str, Any]:
        """update_task_state 虚拟工具：Agent 写/更新自己的任务状态（Scratchpad）。

        接受两种形式：
        - state: 完整 markdown 文本（目标/计划编号步骤/已确认结论/下一步），全量替换；
        - 结构化参数（goal/plan 列表/findings 列表/next），拼成 markdown 后全量替换。
        状态始终全文注入后续每步 prompt（<2000 字符），是 Agent 的持久工作记忆。
        """
        state = str(args.get('state') or '').strip()
        if not state:
            goal = str(args.get('goal') or '').strip()
            plan = args.get('plan') if isinstance(args.get('plan'), list) else []
            findings = args.get('findings') if isinstance(args.get('findings'), list) else []
            next_action = str(args.get('next') or '').strip()
            parts = []
            if goal:
                parts.append(f'## 目标\n{goal}')
            if plan:
                parts.append('## 计划\n' + '\n'.join(
                    f'{i+1}. {str(p).strip()}' for i, p in enumerate(plan) if str(p).strip()))
            if findings:
                parts.append('## 已确认\n' + '\n'.join(
                    f'- {str(f).strip()}' for f in findings if str(f).strip()))
            if next_action:
                parts.append(f'## 下一步\n{next_action}')
            state = '\n\n'.join(parts)
        if not state:
            return {'ok': False, 'error': 'empty_state: 需要 state 文本或 goal/plan/findings/next 参数'}
        # 上限保护：状态是“压缩后的记忆”，不是日志——超限拒绝并提示精简
        if len(state) > 2000:
            return {'ok': False, 'error': f'state_too_long:{len(state)}/2000',
                    'hint': '状态应是最精炼的工作记忆（目标/计划/关键结论/下一步），不是步骤日志。请压缩到 2000 字符内重写。'}
        try:
            self._task_state_path.write_text(state + '\n', encoding='utf-8')
        except OSError as exc:
            return {'ok': False, 'error': f'write_failed:{exc}'}
        return {'ok': True, 'size': len(state),
                'hint': '已保存。该状态每步都会完整注入，相当于你的持久工作记忆；请随时用 update_task_state 更新进度（标记已完成项）。'}

    def _make_plan(self, args: dict[str, Any]) -> dict[str, Any]:
        """make_plan 虚拟工具：Agent 提交整体攻击计划（多步、含依赖）。

        把"先制定完整攻击计划，再分解执行"装进自主循环：计划存进 InvestigationState，
        每步 prompt 注入当前计划与进度；执行时对照计划推进、按观察修订（可重新 make_plan）。

        参数：steps 数组，每步 {goal 必需, tool 可选, depends_on 可选[前序步骤号]}
        步骤号从 1 开始，depends_on 引用的是第几步（如 第3步依赖第1步 -> depends_on:[1]）。
        """
        steps_raw = args.get('steps')
        if not isinstance(steps_raw, list) or not steps_raw:
            return {'ok': False, 'error': 'empty_steps: 需要非空 steps 数组（每步至少含 goal）',
                    'hint': '例: steps=[{goal:"识别文件类型",tool:"file_analyzer"},{goal:"提取隐写",tool:"advanced_zsteg",depends_on:[1]}]'}
        normalized: list[dict] = []
        for i, s in enumerate(steps_raw, 1):
            if not isinstance(s, dict):
                continue
            goal = str(s.get('goal') or s.get('step') or '').strip()
            if not goal:
                continue
            dep = s.get('depends_on')
            if not isinstance(dep, list):
                dep = [dep] if dep else []
            dep_nums = []
            for d in dep:
                try:
                    n = int(d)
                    if 1 <= n < i:
                        dep_nums.append(f'S{n}')
                except (TypeError, ValueError):
                    continue
            normalized.append({'goal': goal, 'tool': str(s.get('tool') or '').strip(),
                               'depends_on': dep_nums})
        if not normalized:
            return {'ok': False, 'error': 'bad_steps: 没有任何含 goal 的有效步骤'}
        if len(normalized) > 12:
            return {'ok': False, 'error': 'too_many_steps: 计划最多 12 步，请合并同类动作'}
        self.investigation.set_plan(normalized)
        done, total = self.investigation.plan_progress()
        # 计划步数多 → 追加预算，让复杂计划跑得完（少于 3 步不追加）
        extended = self._extend_budget(max(0, total - 4) * 2) if total >= 3 else self._effective_budget()
        return {'ok': True, 'steps': total, 'done': done,
                'budget': extended,
                'hint': '计划已生效，每步都会注入；已按计划步数扩展执行预算。'
                        '完成一步就用 update_task_state 记录；若观察证明计划走偏，可重新 make_plan 修订。'}

    def _advance_plan(self, plan_step: Any = None, *, outcome: str = '',
                      step_completed: bool = False) -> list[dict[str, Any]]:
        """只在实验完成后，按明确证据推进显式绑定的计划步骤。

        旧实现的问题有三层：
        1. 工具未报错就先推进，随后才发现输出无信息量；
        2. 仅凭工具名相同就把步骤标 done；
        3. 计划 id 是 S1/S2，却把 plan_step 强转成 "1"，显式绑定经常根本匹配不到。

        新规则：post-execution analyzer 明确 ``step_completed=true``，且实验结果为
        supports/refutes（有效实验已经回答了问题）才可推进；invalid/inconclusive 永不推进。
        依赖步骤未完成时也不推进。工具名回退被删除。
        """
        if not step_completed or outcome not in ('supports', 'refutes'):
            return []
        steps = self.investigation._current_plan()
        if not steps or plan_step is None:
            return []
        raw = str(plan_step).strip().upper()
        if not raw:
            return []
        if raw.isdigit():
            raw = f'S{raw}'
        elif raw.startswith('S') and raw[1:].isdigit():
            raw = f'S{int(raw[1:])}'
        else:
            return []
        status = {str(s.get('id')): str(s.get('status') or 'pending') for s in steps}
        for s in steps:
            if str(s.get('id')) != raw or s.get('status') != 'pending':
                continue
            deps = []
            for x in (s.get('depends_on') or []):
                d = str(x).strip().upper()
                deps.append(f'S{d}' if d.isdigit() else d)
            if any(status.get(d) != 'done' for d in deps):
                return []
            self.investigation.mark_plan_step(raw, 'done')
            return [{'id': raw, 'goal': s.get('goal'), 'explicit': True,
                     'outcome': outcome}]
        return []

    # ---- 假设闭环（此前 InvestigationState 的假设机制在主循环里从未被调用过）----
    # 变量1 实证：step1 的 thought 已写明"需要构造 args=GLOBALS"，但没有任何结构承载它，
    # step2 改试 ?args=flag 之后，这条正确路径就永久丢失了 → 闭环保不住自己的假设。
    # 显式候选的保守抽取：只认 ?name=value / &name=value，以及形如 name=value 的键值候选。
    _CANDIDATE_RE = re.compile(r'(?:\?|&)([A-Za-z_][A-Za-z0-9_]{0,30})=([A-Za-z0-9_.\-]{1,40})')
    _KV_RE = re.compile(r'(?<![A-Za-z0-9_/.])([A-Za-z_][A-Za-z0-9_]{1,24})=([A-Za-z0-9_.\-]{1,40})(?![A-Za-z0-9_/:.])')
    _KV_STOP = frozenset((
        'http', 'https', 'file', 'ftp', 'url', 'uri', 'eval', 'include', 'require',
        'var_dump', 'php', 'html', 'utf', 'content', 'type', 'charset', 'user', 'pass',
        'password', 'token', 'key', 'host', 'port', 'path', 'method', 'mode', 'action',
    ))

    @staticmethod
    def _norm_hyp(text: str) -> str:
        return re.sub(r'\s+', '', str(text or '')).lower()

    def _absorb_hypotheses(self, plan: dict[str, Any], thought: str) -> list[str]:
        """把 LLM 自己提出的候选落成 InvestigationState 里可追踪的假设，返回新增 id。

        优先用显式字段 hypotheses；未给时用保守正则从 thought 兜底抽取，
        仅取形如 name=value 的候选，避免把普通叙述当假设。
        """
        texts: list[str] = []
        raw = plan.get('hypotheses')
        if isinstance(raw, list):
            texts.extend(str(x).strip() for x in raw if str(x).strip())
        elif isinstance(raw, str) and raw.strip():
            texts.append(raw.strip())
        if not texts and thought:
            for m in self._CANDIDATE_RE.finditer(thought):
                texts.append(f'{m.group(1)}={m.group(2)}')
            for m in self._KV_RE.finditer(thought):
                if m.group(1).lower() in self._KV_STOP:
                    continue
                texts.append(f'{m.group(1)}={m.group(2)}')
        known = {self._norm_hyp(h.get('text', '')) for h in self.investigation.hypotheses()}
        new_ids: list[str] = []
        for t in texts[:6]:
            key = self._norm_hyp(t)
            if not key or key in known:
                continue
            hyp_id = self.investigation.add_hypothesis(
                t, confidence=0.5, source='AutonomousSolveLoop')
            if hyp_id:
                known.add(key)
                new_ids.append(hyp_id)
        return new_ids

    def _match_hypothesis(self, plan: dict[str, Any], args: dict[str, Any]) -> str:
        """解析实验绑定的假设；显式 id 优先，隐式匹配必须 key+value 唯一。

        旧实现只检查 value 是否出现在 args 的 JSON 字符串中，像 flag/admin/0/文件名
        这类常见值会把结果绑到错误假设，甚至把已确认假设重新匹配后再“证伪”。
        """
        exp = plan.get('experiment') if isinstance(plan.get('experiment'), dict) else {}
        explicit = str(exp.get('hypothesis_id') or plan.get('hypothesis_id') or '').strip().upper()
        hyps = [h for h in self.investigation.hypotheses() if h.get('status') == 'open']
        if explicit:
            return explicit if any(str(h.get('id')).upper() == explicit for h in hyps) else ''
        flat = {str(k).lower(): str(v).lower() for k, v in (args or {}).items()
                if isinstance(v, (str, int, float, bool))}
        matches: list[str] = []
        for h in hyps:
            m = re.search(r'([a-z_][a-z0-9_]{0,30})=([a-z0-9_.\-]{1,40})',
                          str(h.get('text') or '').lower())
            if m and flat.get(m.group(1)) == m.group(2):
                matches.append(str(h.get('id') or ''))
        return matches[0] if len(matches) == 1 else ''

    @staticmethod
    def _looks_uninformative(obs_text: str) -> bool:
        """判断"成功但没有信息量"的响应（探测无回显 / 与基线无差异 / 纯 NULL）。

        变量1 实证：?args=flag 返回 NULL（HTTP 200）被判为"成功"，
        既不进失败分类、也不产生任何反馈 → 假设被证伪却无人知晓，
        最终诊断只能给出"没有足够的失败分类信息"。
        """
        t = (obs_text or '').strip()
        if not t:
            return True
        if t.lower() in ('null', 'false', 'none', '[]', '{}', '0'):
            return True
        low = t.lower()
        return any(m in low for m in (
            '长度差=0', 'length_diff=0', 'length diff=0', '与基线一致', '无差异',
            'no difference', 'no result', '未发现', 'nothing found', '"body":"null"',
            '"body": "null"',
        ))

    @staticmethod
    def _experiment_contract(plan: dict[str, Any]) -> dict[str, Any]:
        raw = plan.get('experiment') if isinstance(plan.get('experiment'), dict) else {}
        pre = raw.get('preconditions') or []
        if isinstance(pre, str):
            pre = [pre]
        elif not isinstance(pre, list):
            pre = []
        return {
            'hypothesis_id': str(raw.get('hypothesis_id') or plan.get('hypothesis_id') or '').strip(),
            'purpose': str(raw.get('purpose') or '').strip(),
            'preconditions': [str(x).strip() for x in pre if str(x).strip()][:6],
            'support_if': str(raw.get('support_if') or raw.get('expected_if_true') or '').strip(),
            'refute_if': str(raw.get('refute_if') or raw.get('expected_if_false') or '').strip(),
            'inconclusive_if': str(raw.get('inconclusive_if') or '').strip(),
            'control': str(raw.get('control') or '').strip(),
            'repeat_reason': str(plan.get('repeat_reason') or raw.get('repeat_reason') or '').strip(),
        }

    @staticmethod
    def _experiment_key(tool: str, args: dict[str, Any], contract: dict[str, Any]) -> str:
        """稳定标识“本次实验要回答的问题”，参数变化不应自动变成新问题。"""
        purpose = re.sub(r'\s+', ' ', str(contract.get('purpose') or '')).strip().lower()
        hyp = str(contract.get('hypothesis_id') or '').strip().upper()
        if purpose:
            return f'{hyp or "NOHYP"}::{purpose[:180]}'
        return f'{tool}::{json.dumps(args or {}, sort_keys=True, ensure_ascii=False, default=str)[:220]}'

    @staticmethod
    def _looks_like_echo(args: dict[str, Any], observation: str) -> bool:
        """保守识别“只把输入原样回显”的结果；回显不能证明候选成立。"""
        text = str(observation or '').strip()
        if not text:
            return False
        compact = re.sub(r'\s+', '', text).strip('"\'')
        for value in (args or {}).values():
            if not isinstance(value, str):
                continue
            candidate = re.sub(r'\s+', '', value).strip('"\'')
            if 3 <= len(candidate) <= 300 and compact in (candidate, f'body:{candidate}', f'"body":"{candidate}"'):
                return True
        return False

    def _classify_experiment(self, *, tool: str, args: dict[str, Any], plan: dict[str, Any],
                             observation_obj: Any, observation: str,
                             analysis: dict[str, Any]) -> dict[str, Any]:
        """把工具调用解释为 supports/refutes/inconclusive/invalid 四态。

        机械有效性优先于模型判断。无效实验和不可区分结果永远不改变假设状态。
        refutes 需要：显式实验契约、前置条件成立、执行后分析明确判为 refutes。
        """
        contract = self._experiment_contract(plan)
        hyp_id = self._match_hypothesis(plan, args)
        key = self._experiment_key(tool, args, contract)
        failed = self._tool_failed(observation_obj)
        if failed:
            category, guidance = self._classify_failure(tool, observation)
            return {'outcome': 'invalid', 'reason': guidance, 'category': category,
                    'hypothesis_id': hyp_id, 'experiment_key': key,
                    'purpose': contract.get('purpose', ''), 'repeat_reason': contract.get('repeat_reason', ''),
                    'retryable': category in ('timeout', 'path_error', 'bad_tool_args', 'empty_output'),
                    'tool_scope_failure': category == 'missing_dependency'}
        pre = analysis.get('preconditions_met')
        requested = str(analysis.get('experiment_outcome') or '').strip().lower()
        if pre is False or requested == 'invalid':
            return {'outcome': 'invalid',
                    'reason': str(analysis.get('outcome_reason') or '实验前提未满足，未实际检验假设。'),
                    'category': 'invalid_experiment', 'hypothesis_id': hyp_id,
                    'experiment_key': key, 'purpose': contract.get('purpose', ''),
                    'repeat_reason': contract.get('repeat_reason', ''), 'retryable': True,
                    'tool_scope_failure': False}
        if self._looks_like_echo(args, observation):
            return {'outcome': 'inconclusive', 'reason': '目标仅回显了输入，不能区分候选真伪。',
                    'category': 'echo_only', 'hypothesis_id': hyp_id, 'experiment_key': key,
                    'purpose': contract.get('purpose', ''), 'repeat_reason': contract.get('repeat_reason', ''),
                    'retryable': True, 'tool_scope_failure': False}
        if self._looks_uninformative(observation):
            return {'outcome': 'inconclusive', 'reason': '实验执行成功，但观察不足以区分主要解释。',
                    'category': 'uninformative', 'hypothesis_id': hyp_id, 'experiment_key': key,
                    'purpose': contract.get('purpose', ''), 'repeat_reason': contract.get('repeat_reason', ''),
                    'retryable': True, 'tool_scope_failure': False}
        has_support = bool(contract.get('purpose') and contract.get('support_if'))
        has_refute = bool(has_support and contract.get('refute_if') and hyp_id)
        if requested == 'refutes' and pre is True and has_refute:
            outcome = 'refutes'
        elif requested == 'supports' and pre is not False and has_support:
            outcome = 'supports'
        else:
            outcome = 'inconclusive'
        reason = str(analysis.get('outcome_reason') or '').strip()
        if outcome == 'inconclusive' and not reason:
            reason = ('缺少可复核的实验契约/前置条件/区分性判据，保持未决；'
                      '不要把“工具成功”或 progress_score 当作证据。')
        return {'outcome': outcome, 'reason': reason, 'category': outcome,
                'hypothesis_id': hyp_id, 'experiment_key': key,
                'purpose': contract.get('purpose', ''), 'repeat_reason': contract.get('repeat_reason', ''),
                'retryable': outcome in ('invalid', 'inconclusive'), 'tool_scope_failure': False}

    def _effective_budget(self) -> int:
        """当前生效的步数预算 = 基础 + 动态追加，封顶 ceiling。"""
        return max(1, min(self._budget_ceiling, self.max_steps + self._budget_extra))

    def _extend_budget(self, extra: int) -> int:
        """按计划步数扩展预算（复杂计划需要更多步）。返回调整后的生效预算。"""
        if extra > 0:
            self._budget_extra += extra
        return self._effective_budget()

    def _prior_attempt_text(self) -> str:
        """渲染上一轮尝试的结论/失败原因/事实，作为开局提示注入 prompt。

        治本思路：复杂题单次步数预算必然不够，但失败轮的分析成果是高价值资产，
        开局注入后 Agent 从断点继续（直接构造 exploit），而不是重新解包/侦察。
        """
        prior = getattr(self, 'prior_attempt', {}) or {}
        if not prior:
            return ''
        parts: list[str] = []
        facts = prior.get('confirmed_facts') or []
        if facts:
            lines = []
            for f in facts[-12:]:
                if not isinstance(f, dict):
                    continue
                lines.append(f'- [{f.get("title") or "事实"}] {str(f.get("observation") or "")[:200]}')
            if lines:
                parts.append('上次尝试已确认的事实：\n' + '\n'.join(lines))
        concl = str(prior.get('conclusion') or '').strip()
        if concl:
            parts.append('上次尝试最终结论：\n' + concl[:1500])
        reason = str(prior.get('failure_reason') or '').strip()
        if reason:
            parts.append('上次失败原因：' + reason[:500])
        steps = prior.get('last_steps') or []
        if steps:
            lines = []
            for s in steps[-4:]:
                if isinstance(s, dict) and s.get('title'):
                    lines.append(f'- {s["title"]}: {str(s.get("output") or "")[:150]}')
            if lines:
                parts.append('上次最后几步：\n' + '\n'.join(lines))
        excluded = prior.get('excluded_approaches') or []
        if excluded:
            lines = []
            for ex in excluded[:12]:
                if isinstance(ex, dict) and ex.get('tool'):
                    lines.append(f'- {ex.get("tool")}（{ex.get("category") or "失败"}，已试 {ex.get("count", 1)} 次）')
            if lines:
                parts.append('上次未成功的实验记录（可能是无效实验，不等于假设已证伪）：\n' + '\n'.join(lines))
        if not parts:
            return ''
        attempt = int(prior.get('attempt') or 1)
        parts.append(
            f'【断点续跑】这是第 {attempt} 次尝试。上次的分析成果仍然有效：'
            '不要重新解压附件、不要重新枚举文件、不要重复侦察；'
            '直接从上次断点继续，把步数用于构造 payload/exploit、连远程并验证。'
        )
        return '\n'.join(parts)

    def run(self, *, context: dict[str, Any] | None = None) -> dict[str, Any]:
        if not self.llm or not self.llm.available():
            # 透传真实不可用原因（余额耗尽/key 无效等硬错误）：
            # 否则前端只看到笼统的 "LLM unavailable"，用户要 SSH 查日志才知道该充值。
            # 优先读 _disabled_reason/last_error（客户端禁用后 chat 只会返回"LLM 未配置"）。
            detail = ''
            candidates = [self.llm]
            for attr in ('primary', 'fallback'):
                nested = getattr(self.llm, attr, None)
                if nested is not None:
                    candidates.append(nested)
            for cli in candidates:
                reason = str(getattr(cli, '_disabled_reason', '') or '').strip()
                if reason:
                    detail = reason[:300]
                    break
            if not detail:
                for cli in candidates:
                    err = str(getattr(cli, 'last_error', '') or '').strip()
                    if err:
                        detail = err[:300]
                        break
            if not detail and self.llm is not None:
                try:
                    probe = self.llm.chat('ping')
                    detail = str(getattr(probe, 'text', '') or '').strip()[:300]
                except Exception as exc:
                    detail = str(exc)[:300]
            return {
                'success': False,
                'flag': '',
                'summary': f'autonomous_loop skipped: LLM unavailable {detail}'.strip(),
                'steps_run': [],
                'react_steps': [],
            }

        self.context = context or {}
        last_observation = self._compact_context(self.context)
        final_flag = ''
        stop_reason = ''

        step_no = 0
        while step_no < self._effective_budget():
            step_no += 1
            self._current_step = step_no
            self._banned_tools = set()  # 上一轮的禁用只生效一轮
            # P2: 任务取消——DELETE 后在本步骤边界退出，不再产生幽灵步骤
            from ..jobs import cancelled
            if cancelled():
                stop_reason = '任务已取消（用户删除）'
                self._record_step(step_no, '任务已取消', 'stop', '', {}, stop_reason, 0.0, 0.0)
                break
            guidance = self._read_operator_guidance()
            if guidance:
                last_observation += '\n\n[操作员纠偏（仅作参考；若与原始附件/图像证据冲突，以证据为准）]\n' + '\n'.join(guidance)
            # 计划推进告警持续注入：假进展未修订前每步都提醒（ttl 到期自动停）
            if self._plan_warn:
                last_observation += '\n' + self._plan_warn
                self._plan_warn_ttl -= 1
                if self._plan_warn_ttl <= 0:
                    self._plan_warn = ''
            if self.react.is_stalled(window=3):
                self.board.add(
                    item_type='stalled',
                    value=self.react.guardrail_snapshot(),
                    source='AutonomousSolveLoop',
                    confidence=0.8,
                    tags=['react', 'guardrail'],
                    meta={},
                )
                # 重复的是“实验问题”而不是工具。禁止整个工具会误杀基线/复测/分段读取；
                # 这里只回喂理由要求，不做 tool-wide ban。有目的复测用 repeat_reason 声明。
                last_observation += self._stalled_guidance()
                if self.react.is_stalled(window=6):
                    last_observation += self._search_hint()

            plan = self._ask_next_action(step_no, last_observation, images=self._pending_images or None)
            action = str(plan.get('action') or '').strip()
            thought = str(plan.get('thought') or plan.get('why') or '').strip()
            tool = str(plan.get('tool') or '').strip()
            args = plan.get('args') if isinstance(plan.get('args'), dict) else {}
            # progress_score 仅保留为 planner 自报/UI 展示；执行前自评不能用于证伪、
            # 计划推进、工具禁用或停滞判断。客观状态由执行后的 experiment_result 决定。
            progress_score = self._safe_float(plan.get('progress_score'), None)
            confidence = self._safe_float(plan.get('confidence'), 0.0)
            # 假设闭环：把 LLM 自己提出的候选登记成可追踪假设（显式字段 + thought 兜底抽取），
            # 否则"打算试什么"随本步结束即蒸发，正确路径会被自己遗忘（变量1 根因之一）。
            self._absorb_hypotheses(plan, thought)

            if action == 'llm_unavailable':
                stop_reason = thought or 'LLM 不可用，已停止自主规划；已执行的确定性工具步骤保留。'
                self._record_step(step_no, '模型调用失败，停止自主规划', 'llm_unavailable', '', {}, stop_reason, 0.0, 0.0)
                break
            if action == 'planner_error':
                stop_reason = thought or 'LLM 规划输出无法解析，未将错误当作有效推理。'
                self._record_step(step_no, '规划输出无法解析', 'planner_error', '', {}, stop_reason, 0.0, 0.0)
                break

            if action in ('stop', 'done') or tool in ('stop', 'done'):
                stop_reason = thought or str(plan.get('reason') or 'LLM stopped')
                self._record_step(step_no, thought, 'stop', tool, args, stop_reason, progress_score, confidence)
                break

            if action == 'flag' or tool == 'flag':
                candidate = str(plan.get('flag') or args.get('flag') or '').strip()
                if not candidate and isinstance(plan.get('value'), str):
                    candidate = str(plan.get('value')).strip()
                verdict = self._review_flag(candidate)
                reviewed = verdict['reviewed']
                self._record_step(step_no, thought, 'flag', 'flag', {'flag': candidate}, json.dumps(reviewed, ensure_ascii=False), progress_score, confidence)
                if verdict.get('accepted'):
                    final_flag = verdict.get('flag') or candidate
                    self._flag_origin = 'planner'      # 模型自报 → 走防注入校验（须在本轮证据里）
                    break
                last_observation = f'候选 flag 未通过 review: {reviewed}'
                if verdict.get('recheck'):
                    last_observation += '\n' + verdict['recheck']
                continue

            if not tool:
                self._invalid_steps += 1
                observation = '计划缺少 tool 字段，必须选择一个共享工具。'
                self._record_step(step_no, thought, 'invalid', tool, args, observation, 0.0, confidence)
                # 连续 >=2 次缺 tool / 坏 schema -> 硬停，不再烧光剩余步骤
                if self._invalid_steps >= 2:
                    stop_reason = '连续多次规划输出缺少 tool 字段，停止自主规划避免空转。'
                    self._record_step(step_no, '规划输出无法解析', 'planner_error', '', {}, stop_reason, 0.0, 0.0)
                    break
                last_observation = observation
                continue

            observation_obj = self._run_tool(tool, args)
            # 长输出落盘：工具结果超阈值时写入 outputs/，只把摘要+路径回喂 LLM。
            observation_obj = self._spill_long_output(tool, observation_obj, step_no)
            observation = self._stringify_observation(observation_obj)
            self._collect_images(observation_obj)
            transcribed = self._transcribe_images()
            if transcribed:
                observation = f'{observation}\n{transcribed}'

            # 关键状态固化仍先做；这只是记录事实，不代表假设成立或计划完成。
            self._extract_facts(tool, args, observation_obj, step_no)

            # 执行后分析：planner 的 progress_score 是执行前自评，不再参与证伪/禁用/计划推进。
            if self._tool_failed(observation_obj):
                category, guidance = self._classify_failure(tool, observation)
                analysis = {'success': False, 'preconditions_met': False,
                            'experiment_outcome': 'invalid', 'outcome_reason': guidance,
                            'analysis': guidance, 'recommendations': guidance}
            else:
                analysis = self._analyze_step(
                    thought, tool, args, observation,
                    experiment=self._experiment_contract(plan),
                    images=self._pending_images or None,
                )
            experiment_result = self._classify_experiment(
                tool=tool, args=args, plan=plan, observation_obj=observation_obj,
                observation=observation, analysis=analysis,
            )
            # 记录具体执行工具，评测时可区分 make_plan/update_task_state 等准备动作与主要实验。
            experiment_result.setdefault('tool', tool)
            outcome = str(experiment_result.get('outcome') or 'inconclusive')
            self._record_step(
                step_no, thought, 'tool', tool, args, observation, progress_score, confidence,
                experiment_result=experiment_result,
            )
            self._publish_step_analysis(step_no, thought, tool, args, observation, analysis)
            self.memory.add_step(thought, tool, args, observation, analysis)
            self.board.add(
                item_type='experiment_result', value=dict(experiment_result),
                source='AutonomousSolveLoop', confidence=0.7,
                tags=['experiment', outcome], meta={'reported_progress_score': progress_score},
            )

            # 四态解释：invalid/inconclusive 保持假设 open；只有有效且可区分的结果才能支持/反驳。
            if outcome == 'invalid':
                fail_key = f'{experiment_result.get("experiment_key")}:{experiment_result.get("category")}'
                self.failed_attempts[fail_key] = self.failed_attempts.get(fail_key, 0) + 1
                n = self.failed_attempts[fail_key]
                guidance = (
                    '[实验结果=无效] 本次实验没有真正检验假设；修复环境、参数、路径或前置条件后再做。'
                    '假设保持“待验证”，不得写入“已证伪/死路”。\n' + str(experiment_result.get('reason') or '')
                )
                if n >= 2 and not experiment_result.get('repeat_reason'):
                    guidance += ('\n[重复提醒] 同一个无效实验已重复执行；下一步必须修复具体前提、'
                                 '改成更有区分力的实验，或明确填写 repeat_reason，不能只换参数外观。')
                last_observation = observation[:2100] + '\n\n' + guidance
                self.board.add(
                    item_type='failure_event',
                    value={'tool': tool, 'category': experiment_result.get('category'),
                           'count': n, 'detail': observation[:300],
                           'experiment_key': experiment_result.get('experiment_key'),
                           'outcome': 'invalid'},
                    source='AutonomousSolveLoop', confidence=0.7,
                    tags=['failure', 'invalid_experiment'], meta={},
                )
            elif outcome == 'inconclusive':
                key = str(experiment_result.get('experiment_key') or '')
                self._fail_cat_counts[key] = self._fail_cat_counts.get(key, 0) + 1
                n = self._fail_cat_counts[key]
                guidance = (
                    '[实验结果=无法区分] 实验已运行，但观察既不能支持也不能反驳假设。'
                    '保持假设待验证；下一步先补对照、可观测量或必要前提，再选择更有区分力的实验。\n'
                    + str(experiment_result.get('reason') or '')
                )
                if n >= 2 and not experiment_result.get('repeat_reason'):
                    guidance += ('\n[重复提醒] 同一实验问题已多次无法区分；禁止没有理由的重复。'
                                 '若为随机性/时序采样或处理后复测，请明确 repeat_reason。')
                last_observation = observation[:2100] + '\n\n' + guidance
            else:
                hyp_id = str(experiment_result.get('hypothesis_id') or '')
                evidence_text = (
                    f'{tool} 实验（{experiment_result.get("purpose") or "未命名"}）'
                    f'结果={outcome}：{str(experiment_result.get("reason") or "")[:220]}'
                )
                if hyp_id and outcome == 'supports':
                    self.investigation.add_evidence(
                        evidence_text, supports=hyp_id, source='AutonomousSolveLoop')
                elif hyp_id and outcome == 'refutes':
                    self.investigation.add_evidence(
                        evidence_text, refutes=hyp_id, source='AutonomousSolveLoop')
                    # 只排除这一个有契约、有前提、有区分结果的实验，不扩大成整个工具/方法死路。
                    self.investigation.rule_out(
                        str(experiment_result.get('experiment_key') or evidence_text[:180]),
                        reason='有效实验得到区分性反驳结果', source='AutonomousSolveLoop')
                plan_advanced = self._advance_plan(
                    plan.get('plan_step'), outcome=outcome,
                    step_completed=bool(analysis.get('step_completed')),
                )
                last_observation = observation[:2300]
                if plan_advanced:
                    last_observation += ('\n[计划推进] ' + '、'.join(
                        f'{x.get("id")}（{str(x.get("goal") or "")[:50]}）' for x in plan_advanced))

            if self.memory.should_compress():
                self.memory.compress(llm=self.llm)

            found = self._review_observation_for_flag(observation)
            if found:
                final_flag = found
                self._flag_origin = 'tool_output'
                break

            if analysis.get('flag_found') and analysis.get('flag'):
                verdict = self._review_flag(str(analysis['flag']))
                if verdict.get('accepted'):
                    final_flag = verdict.get('flag') or str(analysis['flag'])
                    self._flag_origin = 'analyzer'
                    break
                last_observation += f'\n[分析] 候选 flag 未通过 review: {verdict["reviewed"]}'
                if verdict.get('recheck'):
                    last_observation += '\n' + verdict['recheck']
            elif analysis.get('terminate'):
                stop_reason = f'LLM 分析建议终止: {analysis.get("recommendations", "")}'
                break
            elif not analysis.get('success', True):
                last_observation += f'\n[上一步分析] {analysis.get("analysis", "")[:300]}'
                if analysis.get('recommendations'):
                    last_observation += f'\n[建议] {analysis.get("recommendations", "")[:300]}'
                last_observation = last_observation[:2800]

        success = bool(final_flag)
        # 台账落盘（verification.py）：**只记录，不改判定**。
        # 该模块自 Stage 0/1 起就存在却零引用、运行时从未加载，于是"谁在什么来源下
        # 提出了这个 flag、是否经过验证"没有落盘——solve/result.json 说成功、
        # challenge.json 说失败这类层间不一致无从追溯。这里补上记录面。
        if success:
            self._record_flag_ledger(final_flag, self._flag_origin)
        summary = 'autonomous_loop found reviewed flag' if success else (stop_reason or 'autonomous_loop exhausted without reviewed flag')
        return {
            'success': success,
            'flag': final_flag,
            'summary': summary,
            'steps_run': self.steps_run,
            'react_steps': self.react.summary(),
            'flag_verified': self._flag_verified,
            'flag_origin': self._flag_origin,
            'solve_status': self._ledger_status,
            'ledger_reject': self._ledger_reject,
        }

    def _record_flag_ledger(self, flag: str, origin_source: str) -> None:
        """把候选 flag 与本次运行结论写入 VerificationLedger（只记录，不改判定）。

        `origin_source` 取 planner/analyzer 时走 propose_candidate 的防注入校验：
        模型自报的 flag 必须能在**本轮累积工具证据**里找到，否则被记为 `injected`——
        这正是"别题 flag 被抄进提示词、模型再把它交出来"的直接防线。

        状态语义：本地 `_review_flag` 通过只算 `has_candidate`；`verified` 需要平台
        提交回执（SUBMIT_ACCEPTED），那条链路由提交侧接入，本阶段不冒充已验证。
        """
        try:
            from ..verification import (VerificationLedger, propose_candidate,
                                        record_verification, solve_status_for,
                                        SUBMIT_SKIPPED)
        except Exception:
            return
        try:
            ledger = VerificationLedger(self.work_dir)
            evidence = '\n'.join(str(s.get('observation') or '') for s in self.steps_run[-15:])
            cand = propose_candidate(
                challenge=self.challenge if isinstance(self.challenge, dict) else {},
                flag=flag,
                source=origin_source or 'tool_output',
                run_id=str(getattr(self, '_run_id', '') or ''),
                evidence=evidence[:2000],
                ledger=ledger,
                accumulated_evidence=evidence,
            )
            if getattr(cand, 'accepted_as_candidate', False):
                # 本地 review 通过：如实记为"尚无平台回执"，不写成 accepted
                record_verification(
                    candidate=cand, method='autonomous_review', outcome=SUBMIT_SKIPPED,
                    detail='本地 _review_flag 通过；平台提交回执未接入（阶段一）',
                    ledger=ledger)
            self._ledger_status = solve_status_for(cand, None)
            ledger.append('run', {
                'solve_status': self._ledger_status,
                'flag_origin': origin_source,
                'candidate_reject_reason': str(getattr(cand, 'reject_reason', '') or ''),
                'format_ok': bool(getattr(cand, 'format_ok', False)),
                'submit_eligible': bool(getattr(cand, 'submit_eligible', False)),
            })
            # 候选被判非法/注入（例如模型自报的 flag 不在本轮证据里）：
            # 一律不算已确认，并把原因留在实例上供上游看到——诚实优先于"看起来成功"。
            if not bool(getattr(cand, 'accepted_as_candidate', False)):
                self._flag_verified = False
                self._ledger_reject = str(getattr(cand, 'reject_reason', '') or 'rejected')
        except Exception:
            pass

    @staticmethod
    def _parse_json_plan(text: str) -> dict[str, Any] | None:
        """宽容解析 LLM 规划输出：整体 JSON → 首个 {…} 块 → 括号/字符串状态补全 → thought 兜底。

        修复"规划输出被截断即整轮终止"：原实现只认完整 JSON（正则要求闭合 `}`），
        对截断/带围栏/字符串未闭合的输出一律返回 None，导致 planner_error 一击终止。
        """
        t = (text or '').strip()
        # 去掉 ```json … ``` 围栏
        t = re.sub(r'^\s*```(?:json)?\s*', '', t)
        t = re.sub(r'\s*```\s*$', '', t)
        try:
            data = json.loads(t)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
        m = re.search(r'\{[\s\S]*\}', t)
        if m:
            try:
                data = json.loads(m.group(0))
                if isinstance(data, dict):
                    return data
            except Exception:
                pass
        # 第三条路：从首个 { 起做字符串/转义/括号状态扫描，补全未闭合部分
        i = t.find('{')
        if i < 0:
            return None
        body = t[i:]
        stack: list[str] = []
        in_str = esc = False
        for ch in body:
            if in_str:
                if esc:
                    esc = False
                elif ch == '\\':
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch in '{[':
                stack.append('}' if ch == '{' else ']')
            elif ch in '}]':
                if stack:
                    stack.pop()
        fixed = body
        if in_str:
            fixed += '"'
        fixed = fixed.rstrip().rstrip(',')
        fixed = re.sub(r',\s*"[^"]*"\s*:\s*$', '', fixed)   # 去掉悬空的 "key":
        fixed += ''.join(reversed(stack))
        try:
            data = json.loads(fixed)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
        # 兜底：至少把 thought 抠出来 —— 上层会据此走 schema 纠错重试，而不是直接终止
        mt = re.search(r'"thought"\s*:\s*"((?:[^"\\]|\\.)*)', t)
        if mt:
            return {'thought': mt.group(1)}
        return None

    @staticmethod
    def _validate_plan(data: dict[str, Any]) -> list[str]:
        """schema 校验：返回缺失/非法字段清单（空列表 = 通过）。

        修复 misc14 根因：LLM 返回缺 tool 字段的 {"action":"tool"} 时，
        之前被原样接受导致整轮空转；现在逐字段校验并驱动纠错重试。
        """
        errors: list[str] = []
        action = data.get('action')
        if not isinstance(action, str) or action not in VALID_ACTIONS:
            errors.append('action 字段必须是 tool/flag/stop/done 之一')
        if not isinstance(data.get('thought'), str) or not str(data.get('thought', '')).strip():
            errors.append('thought 字段缺失或为空')
        if action == 'tool' and not (isinstance(data.get('tool'), str) and data['tool'].strip()):
            errors.append('action=tool 时必须提供非空 tool 字段')
        if not isinstance(data.get('args'), dict):
            errors.append('args 字段必须是 JSON 对象')
        tool = str(data.get('tool') or '')
        if (action == 'tool' and tool not in ('make_plan', 'update_task_state', 'read_output_file')
                and not isinstance(data.get('experiment'), dict)):
            errors.append('主要工具调用必须提供 experiment 对象（purpose/preconditions/support_if/refute_if）')
        return errors

    def _chat_with_images(self, prompt: str, images: Any = None):
        """带图调用规划/分析；文本模型或网关拒绝图片时去掉图片重试一次纯文本。"""
        if not images:
            return self.llm.chat(prompt, json_mode=True)
        rep = self.llm.chat(prompt, json_mode=True, images=images)
        text = (rep.text or '').strip()
        if text.startswith(_LLM_FAILURE_PREFIXES):
            return self.llm.chat(prompt, json_mode=True)
        return rep

    def _ask_next_action(self, step_no: int, last_observation: str, images: Any = None) -> dict[str, Any]:
        prompt = self._build_prompt(step_no, last_observation)
        text = ''
        # 瞬时错误（网关抖动/连接中断）退避重试 3s/6s，不要一次失败就终止整轮
        # （llama-pwn 第 10 轮重试实证：Connection error 一次就 llm_unavailable 整轮死）
        for attempt in range(3):
            try:
                rep = self._chat_with_images(prompt, images)
            except RuntimeError as exc:  # failover 标记的不可恢复硬错误（余额/鉴权）
                fatal = getattr(exc, 'fatal', False)
                info = str(exc)[:400] + ('（已终止本轮，不会继续尝试/烧步）' if fatal else '')
                return {'action': 'llm_unavailable', 'thought': f'LLM 调用不可恢复: {info}'}
            text = (rep.text or '').strip()
            if not text.startswith(_LLM_FAILURE_PREFIXES):
                break
            if attempt < 2:
                time.sleep(3 * (attempt + 1))
        if text.startswith(_LLM_FAILURE_PREFIXES):
            return {'action': 'llm_unavailable', 'thought': text}
        data = self._parse_json_plan(text)
        if data is None:
            # 解析失败与 schema 失败同等待遇：交给下面的纠错重试路径，
            # 而不是 return planner_error 一击终止整轮（变量1 题的根因）。
            data = {}
        errors = self._validate_plan(data)
        if not errors:
            return data
        # 带纠错的二次/三次调用：把坏输出原文 + 缺失字段清单回喂，最多重试 2 次
        bad_output = text[:1500]
        for _ in range(2):
            correction = (
                '你上一次的输出未通过格式校验，问题如下：\n- ' + '\n- '.join(errors) +
                '\n上一次输出原文（请勿再返回）：\n' + bad_output + '\n\n'
                '请严格重新输出单个 JSON 对象，确保包含 thought/action/tool/args 字段，'
                'action 只能是 tool/flag/stop/done。'
            )
            rep = self.llm.chat(prompt + '\n\n' + correction, json_mode=True)
            text = (rep.text or '').strip()
            data = self._parse_json_plan(text)
            if data is None:
                continue
            errors = self._validate_plan(data)
            if not errors:
                return data
        return {'action': 'planner_error', 'thought': f'连续多次规划输出未通过 schema 校验，停止空转: {text[:200]}'}

    # 工具可见性路由：按解题目类别只注入相关工具子集（借鉴承影"可见性即上下文预算"）。
    # 核心工具全类别可见；专项工具按类别路由，未列出的工具用 ctf_list_tools 按需查看。
    _CORE_TOOLS = {
        'read_text', 'read_file', 'web_search', 'skill_info', 'skill_file', 'search_skills',
        'environment_check', 'install_dependency', 'git_history_scan',
        'local_python', 'local_shell', 'ctf_environment', 'ctf_list_tools', 'ctf_tool_help',
        'ctf_run_tool', 'inspect_file', 'strings', 'base_decode', 'tail_decode',
        # 跨类别的外部能力桥：把任务交给 DSH（基础工具 + 87 个逆向技能）。
        # 必须在这里，否则不会出现在工具清单里，而 _FORMAT_PREFIX 要求
        # "tool 必须是下方可用工具列表中的名字"，等于该工具对模型不可见。
        'dsh_task', 'dsh_task_status', 'dsh_task_cancel', 'dsh_task_resume',
        'dsh_capability_health', 'dsh_budget_status',
        'read_output_file',  # 长输出落盘配套（loop 层虚拟工具）
    }
    _TOOL_ROUTES = {
        # 类别（小写）→ 该类别追加的专项工具
        'web': {'http_recon', 'fetch_source', 'remote_raw', 'parse_url'},
        'pwn': {'checksec', 'elf_symbols', 'disasm_func', 'run_binary', 'gdb_dump',
                'extract_data_tables', 'angr_solve', 'remote_raw'},
        'reverse': {'checksec', 'elf_symbols', 'disasm_func', 'run_binary', 'gdb_dump',
                    'extract_data_tables', 'angr_solve'},
        'crypto': {'parse_url', 'remote_raw'},
        'misc': {'png_hidden_zip', 'qr_decode', 'extract_embedded_images', 'read_image_text',
                 'verify_08_glyphs', 'ascii_extract'},
        'forensics': {'png_hidden_zip', 'qr_decode', 'extract_embedded_images', 'read_image_text',
                      'verify_08_glyphs', 'ascii_extract'},
        'osint': {'parse_url', 'read_image_text', 'verify_08_glyphs'},
        'blockchain': {'parse_url', 'remote_raw'},
        'cloud': {'parse_url', 'remote_raw'},
    }

    # 中文字符预算：低上下文模型（n_ctx=4096 ≈ 1.2 万字符）下也不至于整段丢失。
    # 只对可变上下文生效，输出格式约束（_FORMAT_PREFIX）不计入、且放在最前保底。
    _CTX_BUDGET = 12000

    # 输出格式约束：放在提示最前，确保截断时 schema 永不丢失（misc14 的关键修复之一）。
    _FORMAT_PREFIX = (
        '【输出格式】必须严格只输出一个 JSON 对象，不要输出其他文字：\n'
        '工具依赖缺失：先 environment_check，再 install_dependency(package,manager,reason)，安装后重试原实验；不能证伪题目假设。\n'
        '面向人说明 thought：具体线索→为什么选这个实验；结论写关键结果和下一步，避免完成步骤/继续分析等套话。\n'
        '{"thought":"理由","action":"tool|flag|stop|done","tool":"工具名","args":{},'
        '"hypotheses":["候选"],"plan_step":"S1",'
        '"experiment":{"hypothesis_id":"H1","purpose":"本次要回答的问题",'
        '"preconditions":["必要前提"],"support_if":"支持时应看到什么",'
        '"refute_if":"反驳时应看到什么","inconclusive_if":"什么结果无法区分",'
        '"control":"对照/基线"},"repeat_reason":"",'
        '"progress_score":0.0,"confidence":0.0}\n'
        'action=tool 时 tool 与 experiment 必填；args 必须是对象。'
        '实验至少回答：验证哪个假设、必要前提、支持判据、反驳判据、无法区分条件。\n'
        'progress_score 仅为自报/UI 展示，不会证伪假设或推进计划；'
        '相同实验若为随机性采样、时序复测或处理后验证，必须填写 repeat_reason。\n\n'
    )
    _SCHEMA_TAIL = (
        '{"thought":"理由","action":"tool|flag|stop|done","tool":"工具名","args":{},'
        '"experiment":{"hypothesis_id":"H1","purpose":"问题","preconditions":["前提"],'
        '"support_if":"支持判据","refute_if":"反驳判据","inconclusive_if":"无法区分",'
        '"control":"对照"},"repeat_reason":"","progress_score":0.0,"confidence":0.0}'
    )

    def _build_prompt(self, step_no: int, last_observation: str) -> str:
        """使用 Jinja2 模板渲染解题提示（BUUCTF 风格）。

        修复 misc14 的 token 预算问题：输出格式约束放最前（_FORMAT_PREFIX），
        上下文按 题目->工具->技能->侦察->观察->黑板->附件->历史 的保底优先级
        截断到 _CTX_BUDGET 内；模板路径同样前置格式约束。
        """
        board_items = list(reversed(self.board.all()[-30:]))
        attachments = []
        att_dir = self.work_dir / 'attachments'
        if att_dir.exists():
            for directory, dirs, files in os.walk(att_dir):
                if '.git' in dirs:
                    attachments.append(str(Path(directory).relative_to(self.work_dir)) + '/.git/ (Git 仓库；用 git -C 查看历史)')
                dirs[:] = sorted(d for d in dirs if d not in {'.git', 'node_modules', '__pycache__', '.venv'})
                attachments.extend(str((Path(directory) / f).relative_to(self.work_dir)) for f in sorted(files))
                if len(attachments) >= 50:
                    attachments = attachments[:50]
                    break
        skills_block = ''
        if self.context and self.context.get('_skills_text'):
            # 分类 skill 全文 + skill 库导航提示：给足预算，否则 skill 方法论全被砍掉
            skills_block = self.context['_skills_text'][:3000]
        methods_block = ''
        if self.context and self.context.get('_hermes_methods'):
            methods_block = self.context['_hermes_methods'][:1500]

        history_summary = self.memory.get_summary()[:2500]
        # 紧凑工具目录：全部工具一行一个可见；兼容旧 registry 替身/插件。
        if self.tool_registry:
            compact = getattr(self.tool_registry, 'format_compact', None)
            # 工具可见性路由：按题目类别只注入相关子集，未列出的用 ctf_list_tools 按需查。
            cat = str((self.challenge or {}).get('category') or 'Misc').lower()
            route = self._TOOL_ROUTES.get(cat, set())
            include = sorted(self._CORE_TOOLS | route)
            if callable(compact):
                tools_text = compact(include=include)[:3600]
            else:
                legacy = getattr(self.tool_registry, 'format_for_prompt', None)
                tools_text = legacy()[:3600] if callable(legacy) else ''
            # 未列出的工具仍可访问：告知 Agent 用 ctf_list_tools 查看全量
            all_names = self.tool_registry.names()
            hidden = [n for n in all_names if n not in include]
            if hidden:
                tools_text += (f'\n[工具库] 本题已按类别(category={cat})展示常用工具子集。'
                               f'还有 {len(hidden)} 个工具未列出'
                               f'（{"、".join(hidden[:8])}{"等" if len(hidden) > 8 else ""}），'
                               '确认需要时用 ctf_list_tools() 查看全部工具与签名。')
        else:
            tools_text = ''
        # 长输出落盘配套：read_output_file 是 loop 层虚拟工具（不在注册表），
        # 必须在工具目录里显式告知 LLM——大输出落盘后按此读取全文。
        tools_text = (tools_text + '\n- read_output_file(path): 读取已落盘的长输出全文'
                      + '（工具返回 spilled=true 并给出 outputs/xxx.txt 路径时用）')
        unavailable = getattr(self, '_unavailable_subtools', {})
        if unavailable:
            tools_text += '\n[本轮执行环境] 已确认不可用的调用：' + '; '.join(unavailable.values()) + '。不要重复调用；改用已经可用的工具或修复环境后 ctf_list_tools(refresh=True)。'
        # 题目信息只暴露题面字段：剔除以 _ 开头的内部键（如 `_hermes_methods` 方法卡原始 dict、
        # `_hermes_methods_text`）。否则别题方法卡里的 flag 会随 question 一起进提示词。
        # 实测证据：按 pm_agent.py:919 的方式放入 3 张 Web 方法卡后，challenge JSON 由 237
        # 涨到 7054 字符，而 `[:2000]` 窗口内就出现了另一道题的 flag{...}，
        # 模型卡壳时看到自己提示词里现成的 flag 字符串，正是"假 flag"的诱导来源。
        _q = ({k: v for k, v in self.challenge.items() if not str(k).startswith('_')}
              if isinstance(self.challenge, dict) else self.challenge)
        question_text = json.dumps(_q, ensure_ascii=False, indent=2)[:2000]

        # 远程靶机提示（Pwn/Web 题有 instance.url 时）：引导连靶机而非只做本地静态分析。
        # llama-pwn 教训：Agent 25 步全在本地读 patch/checksec，从未连 docker.qingcen.net:49058。
        instance_text = ''
        inst = self.challenge.get('instance') if isinstance(self.challenge, dict) else None
        if isinstance(inst, dict) and inst.get('url'):
            instance_text = (
                f"远程靶机: {inst['url']}。这是可交互的在线环境，不要只做本地静态分析："
                "用 remote_raw 工具连它收发原始字节（data_hex 传十六进制），"
                "或用 local_python 写 socket 脚本做多轮交互。"
                "本地先用附件二进制复现协议/漏洞，再打远程。"
            )

        # 已确认事实：黑板 confirmed_fact（解压路径/文件指纹/关键代码线索）独立成段、
        # 高优先级保留——防止长任务上下文退化遗忘（llama-pwn step20 后忘了已解压）。
        facts = [x.get('value') for x in self.board.all() if x.get('type') == 'confirmed_fact']
        facts_text = ''
        if facts:
            parts = []
            for f in facts[-12:]:
                title = str(f.get('title') or '事实').strip()
                body = str(f.get('observation') or '').strip()
                if body:
                    parts.append(f'- [{title}] {body[:220]}')
            if parts:
                facts_text = '\n'.join(parts)

        # 构建失败方法提示
        failed_hint = ''
        repeated_fails = {k: v for k, v in self.failed_attempts.items() if v >= 2}
        if repeated_fails:
            failed_items = []
            for k, v in list(repeated_fails.items())[:5]:
                failed_items.append(f'{k}(x{v})')
            failed_hint = ('\n!! 以下具体实验重复无效/无法执行；不要据此否定假设。'
                           '先修复前提、改实验设计，或说明 repeat_reason：'
                           + ', '.join(failed_items) + '\n')

        recon_text = json.dumps(self.recon, ensure_ascii=False, indent=2)[:1500]
        # Preserve recent evidence and usable JSON instead of cutting midway through old raw output.
        compact_items = []
        for item in board_items:
            packed = dict(item) if isinstance(item, dict) else {'value': str(item)}
            packed['value'] = json.dumps(packed.get('value'), ensure_ascii=False, default=str)[:650]
            if len(json.dumps(compact_items + [packed], ensure_ascii=False, default=str)) > 3500:
                break
            compact_items.append(packed)
        board_text = json.dumps(compact_items, ensure_ascii=False, default=str)
        attachments_text = json.dumps(attachments, ensure_ascii=False, indent=2)[:600]

        # 工具调用规范 + 阶段化路由：防止 heredoc 参数拆错/绝对路径被拒，
        # 并按解题阶段分组导航（一次灌 30+ 工具名，LLM 每步选择成本高且常选错）
        tool_rules = (
            '【工具调用规范】\n'
            '1. python3 必须用参数数组，禁止 heredoc：args={"tool":"python3","args":["-c","python代码"]}\n'
            '2. 工具名用短名（7z/cat/find/python3），禁止 /usr/bin/xxx 绝对路径（会 invalid_tool_name）\n'
            '3. bash 不可用；组合命令拆成多个单工具调用\n'
            '4. 路径从题目目录相对写（attachments/xxx 或解压出的目录名），不要重复拼接目录名\n'
            '5. 读大文件（源码/补丁/日志）用 read_file(path, start_line=1, end_line=80) 带行号分段读，\n'
            '   按 next_start 继续；不要用 strings/ascii_extract 读文本文件\n'
            '6. 确认过的事实不要再重复验证（解压/枚举/侦察只做一次）\n'
            '7. 附件含 .git 时优先 git -C <真实仓库路径> log/show；不要逐个扫描 .git objects/hooks。\n'
            '8. 证据必须来自本题附件或指定靶机。禁止扫描其他题目目录寻找 Flag；其他题目 WP/历史输出只能参考方法，不能当作本题结果。\n\n'
            '【工具路由：按阶段选，不逐个试】\n'
            '- 解包/侦察: file/inspect_file → ctf_run_tool(7z/find/ls) → read_file\n'
            '- 二进制分析: checksec(保护) → elf_symbols(符号) → disasm_func(反汇编)\n'
            '- 验证/构造: local_python(写脚本算) → run_binary/gdb_dump\n'
            '- 远程交互: remote_raw(原始字节收发) / local_python(socket 多轮)\n'
            '- 卡壳/不熟悉: search_skills(检索技能库) → skill_info(方法论) → skill_file(专题全文) → web_search(WP)\n'
            '- 记状态: update_task_state(goal/plan/findings/next) —— 你的持久工作记忆，每步都注入\n'
            '- 定计划: make_plan(steps=[{goal, tool?, depends_on?}]) —— 开局先提交整体攻击计划\n'
            '- 实验闭环(重要): hypotheses 只登记候选；每次主要动作还要填写 experiment：\n'
            '  hypothesis_id、purpose、preconditions、support_if、refute_if、inconclusive_if、control。\n'
            '  结果四态：supports / refutes / inconclusive / invalid。缺依赖、坏参数、错路径、超时、'
            '纯回显、无对照都不能直接证伪假设。\n'
            '  禁止的是“没有理由地重复同一实验问题”；随机性采样、时序复测、基线/处理后对照可以重复，'
            '但必须写 repeat_reason。只换参数/工具而 purpose 不变，仍然算同一个实验问题。\n'
            '  plan_step 只有在执行后分析确认 step_completed=true 且实验有效时才推进。\n'
        )

        # 进度提示（Hermes 思想）：步数过半时提醒聚焦，避免步数耗尽在侦察上
        progress_hint = ''
        if step_no >= max(2, int(self._effective_budget() * 0.5)):
            done_tools = [str(s.get('tool') or '') for s in self.steps_run if s.get('tool')]
            uniq = []
            for t in done_tools:
                if t not in uniq:
                    uniq.append(t)
            progress_hint = (
                f'\n[进度提醒] 已执行 {step_no}/{self._effective_budget()} 步，剩余 {self._effective_budget() - step_no} 步。'
                f'已用工具: {"→".join(uniq[-8:])}。'
                '请聚焦：若已确认漏洞/编码/隐写方向，尽快收敛——'
                '解包、枚举、读源码这类侦察只做一次，剩余步数用于构造 payload/exploit 并验证。'
            )

        # 断点续跑：上一轮尝试的结论/失败原因/已确认事实（高优先级，紧跟题目）
        prior_text = self._prior_attempt_text()
        # 跨层推理状态（前几层写入的假设/证据/已排除死路）：紧跟题目高优先级注入，
        # 让本层接的是“前面的推理结论”而不是原始题面。
        investigation_text = self.investigation.summary_text()
        if investigation_text:
            prior_text = (investigation_text + '\n\n' + prior_text) if prior_text else investigation_text

        # Scratchpad（自维护任务状态）：始终全文注入——这是 Agent 自己写的持久工作记忆，
        # 压缩比远高于系统重建的摘要，step 25 和 step 5 一样清楚自己在干什么。
        task_state_text = self._load_task_state()

        # 计划-执行循环：无状态且第一步 → 强制规划；有状态 → 定期提醒更新进度。
        # 治逐步试探绕圈的本（llama-pwn 多轮读 patch→checksec→再读 patch 循环）。
        planning_directive = ''
        if step_no == 1 and not task_state_text:
            planning_directive = (
                '【第一步：先制定整体攻击计划，再执行一个最高价值动作】\n'
                '用 make_plan 提交 3~8 步完整计划（每步 goal，可带 tool 和 depends_on 指明依赖前序步骤）。\n'
                '计划覆盖：取证 → 构造/验证 →（有靶机则）远程验证 → flag。\n'
                '只有遇到陌生术语或卡住时才 search_skills(query="具体漏洞/协议术语")，'
                '命中后再用 skill_info/skill_file；不要为查全库浪费步骤。\n'
                '用 update_task_state 保存目标、关键结论和下一步；已完成动作不要重复。'
            )
        elif task_state_text and step_no % 5 == 0:
            planning_directive = (
                '[状态维护] 计划进度可能已过期：用 update_task_state 更新——'
                '标记已完成项、补充新确认的事实、修订下一步。若计划已走偏，直接重写计划（make_plan）。'
            )

        # 多步计划注入：已制定计划时，把当前计划+进度紧跟题目注入，让每一步都对照计划执行
        plan_text = self.investigation.plan_text()
        if plan_text:
            prior_text = (plan_text + '\n\n' + prior_text) if prior_text else plan_text

        # 如果有模板则使用模板，否则降级
        template_str = self.prompts.get('think_next', '')
        if template_str:
            template = self.prompt_env.from_string(template_str)
            rendered = template.render(
                question=question_text + ('\n\n' + instance_text if instance_text else ''),
                history_summary=history_summary + failed_hint,
                tools_text=tools_text,
                skills_text=skills_block,
                methods_text=methods_block,
                recon=recon_text,
                board=board_text,
                attachments=attachments_text,
                confirmed_facts=facts_text,
                prior_attempt=prior_text,
                task_state=task_state_text,
                planning=planning_directive,
                tool_rules=tool_rules,
                progress_hint=progress_hint,
                last_observation=last_observation[:4000],
                step_no=step_no,
                max_steps=self._effective_budget(),
                work_dir=self.work_dir.name,
            )
            # 模板路径也受同一上下文预算约束；格式约束在前缀，工具路由/目录在前段。
            rendered = rendered[:self._CTX_BUDGET]
            return self._FORMAT_PREFIX + rendered

        # 降级：硬编码 prompt。按保底优先级排列上下文，超预算时从尾部（低优先级）丢弃。
        sections: list[tuple[str, str]] = [
            ('题目信息', question_text),
            ('远程靶机', instance_text),
            ('任务状态(你自己维护的,始终准确,按计划执行)', task_state_text),
            ('规划指令', planning_directive),
            ('上一轮尝试结论(断点续跑,不要重复已验证的工作)', prior_text),
            ('已确认事实(重要,不要遗忘,不要重复验证)', facts_text),
            ('工具调用规范', tool_rules),
            ('可用工具', tools_text),
            ('领域专业知识', skills_block),
            ('参考方法卡', methods_block),
            ('侦察信息', recon_text),
            ('上一步观察', last_observation[:4000]),
            ('进度提醒', progress_hint),
            ('黑板线索', board_text),
            ('附件列表', attachments_text),
            ('历史记忆摘要', history_summary + failed_hint),
        ]
        parts: list[str] = []
        total = 0
        for label, content in sections:
            if not content:
                continue
            block = f'{label}:\n{content}\n\n'
            if total + len(block) > self._CTX_BUDGET:
                room = self._CTX_BUDGET - total
                if room > 400:
                    parts.append(block[:room])
                break
            parts.append(block)
            total += len(block)
        body = ''.join(parts)

        return self._FORMAT_PREFIX + (
            '你是 KeeYGeeN CTF Agent 的自主解题循环。\n'
            '观察 -> 假设 -> 实验契约 -> 行动 -> 四态解释 -> 下一实验。\n'
            '无效实验只说明实验没做成；无法区分的结果保持未决。禁止无理由重复同一实验问题，'
            '但允许有预算、有 repeat_reason 的采样、时序复测和对照实验。\n\n'
            + body +
            '若工具报告 ModuleNotFoundError、not_available 或命令不存在，视为该能力当前不可用，'
            '不要换参数重复调用同一依赖；应改用现有标准库、其他可用工具或请求操作员介入。\n'
            '图片附件先抠内嵌图再读：主图常是诱饵，真实 flag 可能在 APP1 缩略图/APP13 预览里；'
            '图像来源的 flag 若含 0/8、1/l、O/0 需放大重读二次确认；操作员建议仅为参考，以图像证据为准。\n'
            f'路径约定: 当前工作目录为题目目录 {self.work_dir.name}, 附件在其 attachments/ 下。'
            '所有文件路径用相对工作目录的路径(如 attachments/xxx.bin), 不要带 local-3957 等前缀, 不要拼接工作目录。'
            '若工具返回 exists=false / file_not_found, 立即换路径。\n\n'
            f'这是第 {step_no}/{self._effective_budget()} 步。严格输出 JSON：\n'
            + self._SCHEMA_TAIL
        )

    def _stalled_guidance(self) -> str:
        """stalled 时的针对性策略注入（P2）：不止提示"换方向"，而是给出具体出路。

        flower 教训：Agent 用裸 ctf_run_tool 反复试错 CLI 参数格式（r2/readelf），
        提示"换方向"不够具体。这里按重复工具给出可执行的替代方案。
        """
        repeated = self.react.repeated_actions(window=3)
        names = [str(r) for r in (repeated or [])][:4]
        base = ('\n[guardrail] 最近在无理由地重复同一实验问题。不要只换参数/工具外观；'
                '请修复前提、增加对照/可观测量，或明确 repeat_reason（采样/时序/处理后复测）。')
        if not names:
            return base
        joined = ', '.join(names)
        if any('ctf_run_tool' in n for n in names):
            # Web 在线靶机分支：题面含 URL 时优先用语义化 http_recon，而非裸 CLI
            ctx_text = json.dumps(self.challenge, ensure_ascii=False) + (self.recon and json.dumps(self.recon, ensure_ascii=False) or '')
            if re.search(r'https?://|:\d{2,5}\b', ctx_text):
                return (
                    base +
                    f'\n[guardrail] 你在反复用 {joined}。'
                    '这是在线靶机（Web）题，多次 HTTP 请求是正常侦察节奏，但请注意：\n'
                    ' - 优先用 fetch_source(url) 拉源码/页面：若返回 PHP 高亮 HTML 会自动清洗成纯文本，'
                    '一次就能读懂（不要反复 GET 同一个 source.php）；\n'
                    ' - http_recon(url) 拿全页面+响应头+框架指纹（args={"url":"http://host:port/"}）；\n'
                    ' - curl 下载的 HTML/JS 文件用 read_text(path) 读全文（不要用 strings 截断）；\n'
                    ' - 定位关键字用 grep（args 数组 ["-n","flag","index.html"]）或 local_python；\n'
                    ' - 需要解析/绕过 JS 校验用 local_python（args={"content":"python代码"}）；\n'
                    ' - 第二关线索常在前端 JS 的关卡变量/接口里。'
                )
            # PE 提示：检查附件 magic 是 MZ 时是 Windows 程序，readelf 不适用
            return (
                base +
                f'\n[guardrail] 你在用 {joined} 重复回答同一个问题，且多为 CLI 参数/前置问题。'
                '这些失败不反驳题目思路；先修复调用格式或改用语义化工具：\n'
                ' - inspect_file(path)：识别文件类型（ELF=Linux / MZ=Windows PE）；\n'
                ' - elf_symbols(path, filter_)：列符号表（ELF/PE 均支持，如 filter_="main"）；\n'
                ' - disasm_func(path, func)：反汇编指定函数；\n'
                ' - extract_data_tables(path, section)：提取数据段比较表（ELF/PE 均支持）；\n'
                ' - run_binary(path, input_text)：运行程序验证 flag 候选（仅 Linux ELF）；\n'
                ' - gdb_dump(path, break_at)：断点取比较期望值。\n'
                'Windows PE（MZ 头）在 Linux 上不能运行验证，用静态表提取 + 前缀约束找候选。'
            )
        if any('strings' in n for n in names):
            return (
                base +
                '\n[guardrail] strings 输出已过滤乱码（highlight 为高价值串）。'
                '若反复 strings 无收获，改用 elf_symbols/disasm_func 看符号与代码，'
                '或 extract_data_tables 提取比较表，再用 run_binary 验证。'
            )
        joined_lower = joined.lower()
        if 'python3' in joined_lower or 'python' in joined_lower:
            return (
                base +
                '\n[guardrail] 你在反复用 python3 且参数格式有问题。正确姿势：'
                'args 必须是数组：{"tool":"python3","args":["-c","python代码"]}。'
                '禁止 heredoc（<<PY）——ctf_run_tool 不走 shell 会拆坏参数。'
                '读文件优先用 read_file(path, start_line, end_line)（带行号、按段读、不截断），'
                '不要用 python 代码去读文件。'
            )
        if '7z' in joined_lower or 'ctf_run_tool' in joined_lower:
            # 查黑板是否有已解压事实，避免反复 7z l / 重新解压
            facts = [x.get('value') for x in self.board.all() if x.get('type') == 'confirmed_fact']
            extracted = [str(f.get('observation') or '') for f in facts if '解压' in str(f.get('title') or '')]
            hint = ''
            if extracted:
                hint = '\n注意：黑板已确认「' + extracted[-1][:160] + '」——不要重复解压/列目录，直接 read_file/find 在该目录继续。'
            return (
                base +
                f'\n[guardrail] 你在反复用 {joined}。附件解压/列目录只需一次。' + hint +
                '\n - 已解压/已确认的事实看上方【已确认事实】段，直接基于它继续；'
                ' - 读补丁/源码用 read_file(path, start_line=1, end_line=80) 分段读；'
                ' - 需要二进制分析用 checksec/elf_symbols/disasm_func 语义化工具。'
            )
        return (base + f'\n[guardrail] 重复实验键：{joined}。请说明当前实验与上次相比改变了'
                '哪项前提、操纵变量或可观测量；若没有变化就挂起该方向，保留恢复点。')

    def _search_hint(self) -> str:
        return ('[搜索] 遇到不认识的题型/工具/协议时，用 web_search 上网搜 WP 或资料，'
                '如 web_search("ctf 题目关键特征 writeup")。')

    def _run_tool(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        # Scratchpad 虚拟工具：loop 层实现（需访问 work_dir），不进注册表
        if tool == 'update_task_state':
            return self._update_task_state(args)
        if tool == 'make_plan':
            return self._make_plan(args)
        if tool == 'read_output_file':
            return self._read_output_file(args)
        if not self.tool_registry:
            return {'ok': False, 'error': 'tool_registry_missing', 'result': None}
        # stalled 强制切换：被禁用的工具直接拒绝（逼 LLM 换路，不再空转）
        if tool in self._banned_tools:
            return {'ok': False,
                    'error': f'tool_banned_after_stall:{tool}（连续重复已被护栏禁用，请改用语义化工具）',
                    'result': None}
        # 白名单预检：虚构/拼错的工具名直接回喂 tool_not_registered，不触达执行层
        if tool not in self.tool_registry.names():
            return {'ok': False, 'error': f'tool_not_registered:{tool}', 'result': None}
        subkey = ':'.join((tool, str(args.get('tool', '')), str(args.get('mode', 'auto'))))
        unavailable = getattr(self, '_unavailable_subtools', {})
        if subkey in unavailable:
            return {'ok': False, 'error': unavailable[subkey],
                    'hint': '本轮已确认此子工具不可用，未重复执行。改用可用工具；环境修复后先 ctf_list_tools(refresh=True) 再试。',
                    'result': None, 'execution_skipped': True}
        try:
            fixed_args = self._normalize_tool_args(tool, args)
        except (FileNotFoundError, OSError) as exc:
            return {'ok': False, 'error': str(exc), 'result': None,
                    'hint': '指定目录不存在，未执行。使用本题目录下真实相对路径或现存绝对目录。'}

        if tool in ('dsh_task', 'dsh_task_status', 'dsh_task_cancel', 'dsh_task_resume',
                    'dsh_capability_health', 'dsh_budget_status'):
            # 执行位置是决策事实：DSH 桥按本题 work_dir 隔离 operation、原始输出和输入哈希。
            # work_dir 不暴露给模型填写，防止跨题读取或把迟到结果挂到错误任务。
            fixed_args['work_dir'] = str(self.work_dir.resolve())
        # 在执行前校验必填参数，直接回传缺失项；比触发 Python TypeError 再盲猜参数省一步。
        describe = getattr(self.tool_registry, 'describe', None)
        if callable(describe):
            try:
                params = (describe(tool) or {}).get('parameters') or {}
                required = [name for name, info in params.items()
                            if isinstance(info, dict) and info.get('required')]
                missing = [name for name in required if name not in fixed_args]
                if missing:
                    return {'ok': False, 'error': f'missing_tool_args:{tool}:{",".join(missing)}',
                            'hint': f'请按工具签名补齐必填参数: {", ".join(missing)}', 'result': None}
            except Exception:
                pass
        health_scope = hashlib.sha256(str(self.work_dir.resolve()).encode()).hexdigest()[:16]
        result = self.tool_registry.run(tool, health_scope=health_scope, **fixed_args)
        if isinstance(result, dict) and 'tool_not_available:' in str(result.get('error', '')):
            self._unavailable_subtools[subkey] = str(result['error'])
        if tool == 'ctf_list_tools' and args.get('refresh') and isinstance(result, dict) and result.get('ok'):
            self._unavailable_subtools.clear()
        return result

    def _spill_long_output(self, tool: str, observation_obj: Any, step_no: int) -> Any:
        """长输出落盘：工具结果超阈值时写入 outputs/，返回摘要+路径结构。

        借鉴承影"长输出落盘只回摘要"：大输出（curl 整页/strings 全量/hexdump）
        不整个塞进上下文，落盘后只回 文件路径 + 长度 + 开头摘要 + 读取指引，
        需要全文时 Agent 用 read_output_file(path) 按需读。上下文让给策略。
        """
        try:
            if not isinstance(observation_obj, dict):
                return observation_obj
            result = observation_obj.get('result', observation_obj)
            text = ''
            if isinstance(result, str):
                text = result
            elif isinstance(result, dict):
                # 取最可能的长文本字段
                for key in ('stdout', 'content', 'output', 'text', 'source', 'body', 'data'):
                    if isinstance(result.get(key), str):
                        text = result[key]
                        if len(text) > self._spill_threshold:
                            break
            if not text or len(text) <= self._spill_threshold:
                return observation_obj
            # 落盘
            safe_tool = ''.join(c for c in tool if c.isalnum() or c in '_-') or 'tool'
            fname = f'step{step_no}_{safe_tool}.txt'
            target = self._output_dir / fname
            target.write_text(text, encoding='utf-8', errors='replace')
            rel = f'outputs/{fname}'
            head = text[:1500].rstrip()
            # 保留原结果里的图片路径（小字段），落盘不影响 _collect_images 收集多模态图
            images = result.get('images') if isinstance(result, dict) else None
            note = (
                f'[长输出已落盘] {tool} 返回 {len(text)} 字符，已写入 {rel}。\n'
                f'以下是开头摘要（约1500字符）；如需完整内容用 read_output_file(path="{rel}") 读取。'
            )
            wrapper: dict[str, Any] = {'ok': True, 'spilled': True, 'tool': tool, 'path': rel,
                                       'length': len(text), 'head': head, 'note': note}
            if images:
                wrapper['result'] = {'images': images}
            return wrapper
        except Exception:
            # 落盘失败不阻塞主流程：退回原始 observation
            return observation_obj

    def _read_output_file(self, args: dict[str, Any]) -> dict[str, Any]:
        """read_output_file 虚拟工具：按需读取已落盘的长输出全文。

        参数 path 为落盘文件相对路径（如 outputs/step7_curl.txt）。
        """
        path = str(args.get('path') or '').strip()
        if not path:
            return {'ok': False, 'error': 'missing_path: 需要 path 参数（落盘文件相对路径）',
                    'hint': '例: read_output_file(path="outputs/step7_curl.txt")'}
        # 路径安全：只允许读 outputs/ 下的文件，防止越权读任意路径
        rel = Path(path)
        if rel.is_absolute() or '..' in rel.parts:
            return {'ok': False, 'error': f'invalid_path:{path}', 'hint': '只允许读取 outputs/ 下的落盘文件'}
        target = (self._output_dir / rel.name).resolve()
        base = self._output_dir.resolve()
        if not str(target).startswith(str(base)):
            return {'ok': False, 'error': f'path_outside_outputs:{path}', 'hint': '只允许读取 outputs/ 下的落盘文件'}
        if not target.exists():
            return {'ok': False, 'error': f'file_not_found:{path}',
                    'hint': '该文件不存在。用 ctf_list_tools 或 ls outputs/ 看有哪些落盘文件'}
        try:
            content = target.read_text(encoding='utf-8', errors='replace')
        except OSError as exc:
            return {'ok': False, 'error': f'read_failed:{exc}'}
        return {'ok': True, 'path': path, 'length': len(content), 'content': content[:12000],
                'truncated': len(content) > 12000}

    def _working_directory(self, raw: str) -> str:
        """Honor a real requested directory; never silently run in a different one."""
        base = self.work_dir.resolve()
        requested = Path(str(raw or '.').strip() or '.')
        candidates = [requested] if requested.is_absolute() else [base / requested]
        if not requested.is_absolute():
            if requested.parts and requested.parts[0] == base.name:
                candidates.append(base.parent / requested)
            if requested.parts[:2] == (base.parent.name, base.name):
                candidates.append(base.parent.parent / requested)
        for candidate in candidates:
            if candidate.is_dir():
                return str(candidate.resolve())
        raise FileNotFoundError(f'working_directory_not_found:{raw}; task_directory={base}')

    def _normalize_tool_args(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        out = dict(args or {})
        for key in ('path', 'file'):
            if key in out and isinstance(out[key], str):
                out[key] = self._resolve_path(out[key])
        if tool in ('local_shell', 'execute_shell_command') and 'cmd' in out and 'command' not in out:
            out['command'] = out.pop('cmd')
        if tool in ('local_python', 'execute_python_code') and 'content' not in out and 'code' in out:
            out['content'] = out.pop('code')
        if tool in ('local_shell', 'execute_shell_command', 'local_python', 'execute_python_code', 'ctf_run_tool'):
            out['cwd'] = self._working_directory(out.get('cwd', ''))
        if tool == 'ctf_run_tool' and out.get('mode') == 'all':
            out['mode'] = 'auto'
        if tool == 'extract_embedded_images' and not out.get('scratch_dir'):
            out['scratch_dir'] = str(self.work_dir / 'scratch')
        return out

    def _resolve_path(self, raw: str) -> str:
        """宽容解析路径：优先 work_dir 相对，其次根目录相对，避免拼接双份目录。"""
        p = Path(raw)
        if p.is_absolute():
            return raw
        base = self.work_dir.resolve()
        candidates = [base / p, base / 'attachments' / p]
        if p.parts and p.parts[0] == base.name:
            candidates.append(base.parent / p)
        if len(p.parts) >= 2 and p.parts[:2] == (base.parent.name, base.name):
            candidates.append(base.parent.parent / p)
        candidates.append(base / 'attachments' / p.name)
        for c in candidates:
            try:
                if c.exists():
                    return str(c)
            except OSError:
                continue
        return str(self.work_dir / p)

    # 关键词：工具输出中值得固化为“已确认事实”的源码/漏洞线索（去重用）
    _FACT_KEYWORDS = (
        'edit_buffer', 'EDIT_BUFFER', 'set_tensor', 'alloc_buffer', 'memcpy',
        'strcpy', 'recv(', 'send(', 'case rpc_cmd', 'rpc_cmd', 'gets(',
        'read(', 'fgets', 'snprintf', 'sprintf', 'buffer_', 'offset',
    )

    def _extract_facts(self, tool: str, args: dict[str, Any], obs: dict[str, Any], step_no: int) -> None:
        """从工具输出提取可复用的关键状态写入黑板 confirmed_fact，防止长任务遗忘。

        覆盖场景（llama-pwn 系列实证）：
        - 7z 解压/列目录 → 记住解压路径与包内文件
        - file 指纹 → 记住文件类型
        - read_file/sed/cat 读源码/补丁 → 记住关键改动行
        """
        try:
            result = obs.get('result') if isinstance(obs, dict) else None
            # 长输出落盘兼容：spilled wrapper 没有 result，但 head 里保留了输出前部，
            # 事实提取（漏洞关键词/解压确认/指纹）只需前部内容，从 head 降级提取。
            if result is None and isinstance(obs, dict) and obs.get('spilled'):
                head = str(obs.get('head') or '')
                if head:
                    result = {'ok': True, 'stdout': head, 'text': head, 'lines': head.splitlines()}
            if not isinstance(result, dict):
                return
            ok = bool(result.get('ok'))
            sub = str(args.get('tool') or '') if isinstance(args, dict) else ''
            # 1) 7z 解压成功
            if ok and tool == 'ctf_run_tool' and sub == '7z':
                argstr = json.dumps(args.get('args', ''), ensure_ascii=False)[:300]
                if ' x ' in f' {argstr} ' or argstr.startswith('["x"') or argstr.startswith('["e"'):
                    cwd = str(result.get('cwd') or self.work_dir)
                    self.board.add(
                        item_type='confirmed_fact',
                        value={'title': f'解压成功(step{step_no})',
                               'observation': f'附件已解压到 {cwd}（7z 命令: {argstr}）。后续用 read_file/find 在该目录定位文件。'},
                        source='AutonomousSolveLoop', confidence=0.9,
                        tags=['hermes', 'confirmed_fact', 'extract'], meta={},
                    )
                elif 'l' in argstr or argstr.startswith('["l"'):
                    self.board.add(
                        item_type='confirmed_fact',
                        value={'title': f'压缩包内容(step{step_no})',
                               'observation': f'7z l 已列出包内文件（见步骤输出）。记住路径，用相对题目目录的路径访问。'},
                        source='AutonomousSolveLoop', confidence=0.85,
                        tags=['hermes', 'confirmed_fact', 'extract'], meta={},
                    )
            # 2) file 指纹
            if ok and tool == 'ctf_run_tool' and sub == 'file':
                stdout = str(result.get('stdout') or '').strip()[:300]
                if stdout:
                    self.board.add(
                        item_type='confirmed_fact',
                        value={'title': f'文件指纹(step{step_no})', 'observation': stdout},
                        source='AutonomousSolveLoop', confidence=0.9,
                        tags=['hermes', 'confirmed_fact', 'file'], meta={},
                    )
            # 3) 读源码/补丁：提取含漏洞关键词的行
            if ok and tool in ('read_file', 'read_text', 'ctf_run_tool'):
                is_patch = sub in ('cat', 'sed') or tool in ('read_file', 'read_text')
                if is_patch:
                    lines = result.get('lines') if tool == 'read_file' else None
                    stdout = str(result.get('stdout') or '') if tool == 'ctf_run_tool' else ''
                    text = result.get('text') or '' if tool in ('read_text', 'read_file') else stdout
                    if lines:  # read_file 已带行号
                        text = '\n'.join(lines)
                    hits = []
                    for kw in self._FACT_KEYWORDS:
                        for line in str(text).splitlines():
                            if kw in line and line not in hits:
                                hits.append(line.strip()[:160])
                    if hits:
                        path = str(args.get('path') or result.get('file') or '?')
                        self.board.add(
                            item_type='confirmed_fact',
                            value={'title': f'关键代码线索(step{step_no})',
                                   'observation': f'{path} 中命中: ' + ' | '.join(hits[:8])},
                            source='AutonomousSolveLoop', confidence=0.8,
                            tags=['hermes', 'confirmed_fact', 'code'], meta={},
                        )
        except Exception:
            pass


    def _record_step(self, step_no: int, thought: str, action: str, tool: str,
                     args: dict[str, Any], observation: str,
                     progress_score: float | None, confidence: float,
                     experiment_result: dict[str, Any] | None = None) -> None:
        title = f'autonomous step {step_no}: {action} {tool}'.strip()
        exp = experiment_result or {}
        output = (
            f'thought={thought}\nargs={json.dumps(args, ensure_ascii=False, default=str)}\n'
            f'experiment_result={json.dumps(exp, ensure_ascii=False, default=str)}\n'
            f'observation={observation[:6500]}'
        )
        self.steps_run.append({'title': title, 'output': output[:8000]})
        self.react.record(
            thought=thought,
            action=action,
            tool=tool,
            args=args,
            observation=observation[:6000],
            progress_score=progress_score,
            confidence=confidence,
            experiment_outcome=str(exp.get('outcome') or ''),
            experiment_key=str(exp.get('experiment_key') or ''),
            experiment_purpose=str(exp.get('purpose') or ''),
            repeat_reason=str(exp.get('repeat_reason') or ''),
        )
        self.board.add(
            item_type='autonomous_step',
            value={'step': step_no, 'thought': thought, 'action': action, 'tool': tool,
                   'args': args, 'observation': observation[:6000],
                   'experiment_result': exp},
            source='AutonomousSolveLoop',
            confidence=max(0.1, min(1.0, confidence or 0.5)),
            tags=['autonomous', action, tool] if tool else ['autonomous', action],
            meta={'reported_progress_score': progress_score,
                  'experiment_outcome': exp.get('outcome'),
                  'experiment_key': exp.get('experiment_key')},
        )
        if self.progress_callback:
            try:
                self.progress_callback(title, json.dumps({
                    'event_id': f'autonomous-{step_no}',
                    'stage': title,
                    'step': step_no,
                    'tool': tool,
                    'status': ({'invalid': 'failed', 'inconclusive': 'inconclusive'}
                               .get(str(exp.get('outcome') or ''),
                                    'failed' if self._tool_failed_text(observation) else 'completed')),
                    'thought': thought or '执行工具以获取下一条线索',
                    'args': args,
                    'summary': self._observation_summary(observation),
                    'observation': observation[:3000],
                }, ensure_ascii=False, default=str))
            except Exception:
                pass

    def _publish_step_analysis(self, step_no: int, thought: str, tool: str, args: dict[str, Any], observation: str, analysis: dict[str, Any]) -> None:
        if not self.progress_callback:
            return
        conclusion = str(analysis.get('analysis') or '').strip()
        recommendations = str(analysis.get('recommendations') or '').strip()
        try:
            self.progress_callback(f'autonomous step {step_no}: tool {tool}', json.dumps({
                'event_id': f'autonomous-{step_no}',
                'stage': f'autonomous step {step_no}: tool {tool}',
                'step': step_no,
                'tool': tool,
                'status': 'failed' if not analysis.get('success', True) or self._tool_failed_text(observation) else 'completed',
                'thought': thought or '执行工具以获取下一条线索',
                'args': args,
                'summary': conclusion or self._observation_summary(observation),
                'observation': observation[:3000],
                'conclusion': conclusion,
                'next_action': recommendations,
            }, ensure_ascii=False, default=str))
        except Exception:
            pass

    def _read_operator_guidance(self) -> list[str]:
        path = self.work_dir / 'solve' / 'operator_guidance.jsonl'
        if not path.is_file():
            return []
        try:
            with path.open('r', encoding='utf-8') as stream:
                stream.seek(self._guidance_offset)
                lines = stream.readlines()
                self._guidance_offset = stream.tell()
            messages = []
            for line in lines:
                try:
                    item = json.loads(line)
                    message = str(item.get('message') or '').strip()
                    if message:
                        messages.append(message)
                except (TypeError, ValueError, json.JSONDecodeError):
                    continue
            return messages[-5:]
        except OSError:
            return []

    @staticmethod
    def _observation_summary(observation: str) -> str:
        try:
            data = json.loads(observation)
            result = data.get('result', data) if isinstance(data, dict) else data
            if isinstance(result, dict):
                error = result.get('error') or result.get('stderr')
                if error:
                    return '工具执行失败：' + str(error).splitlines()[-1][:240]
                stdout = str(result.get('stdout') or '').strip()
                if stdout:
                    return stdout.splitlines()[0][:240]
            if isinstance(result, list):
                return f'工具返回 {len(result)} 条结果'
        except (TypeError, ValueError, json.JSONDecodeError):
            pass
        return observation.strip().splitlines()[0][:240] if observation.strip() else '工具没有返回内容'

    @staticmethod
    def _tool_failed_text(observation: str) -> bool:
        try:
            return AutonomousSolveLoop._tool_failed(json.loads(observation))
        except (TypeError, ValueError, json.JSONDecodeError):
            return AutonomousSolveLoop._tool_failed(observation)

    def _analyze_step(self, thought: str, tool: str, args: dict[str, Any], observation: str,
                      experiment: dict[str, Any] | None = None,
                      images: Any = None) -> dict[str, Any]:
        """执行后分析，并给出四态实验解释。

        ``experiment_outcome`` 不是 planner 的执行前自评，而是看完真实 observation 后的判断。
        机械层仍会覆盖它：工具失败/前置不成立必为 invalid，无信息量/纯回显默认为 inconclusive。
        """
        if not self.llm or not self.llm.available():
            return {'analysis': 'LLM 不可用，无法解释实验结果', 'success': True,
                    'flag_found': False, 'flag': '', 'terminate': False, 'recommendations': '',
                    'experiment_outcome': 'inconclusive', 'preconditions_met': None,
                    'outcome_reason': '缺少执行后分析', 'step_completed': False}

        img_note = '（附有图片时请读出其中的文字；若 flag 来自图片，请在 flag 字段给出并注明来源）' if images else ''
        contract = experiment or {}
        prompt = (
            '你是一个专业的 CTF 安全专家，正在分析一次已经执行完的实验。\n'
            f'题目信息：{json.dumps(self.challenge, ensure_ascii=False, default=str)[:2000]}\n\n'
            f'执行思路：{thought[:500]}\n'
            f'实验契约：{json.dumps(contract, ensure_ascii=False, default=str)[:1200]}\n'
            f'工具调用：{tool}({json.dumps(args, ensure_ascii=False, default=str)[:500]})\n'
            f'命令输出：{observation[:3000]}{img_note}\n\n'
            '必须区分四种结果：\n'
            '- supports：前置成立，观察命中 support_if，支持假设；\n'
            '- refutes：前置成立、实验有区分力，观察命中 refute_if；\n'
            '- inconclusive：实验跑了，但结果无法区分主要解释（空输出、纯回显、无对照等）；\n'
            '- invalid：依赖/路径/参数/连接/权限/必要前提失败，实验根本没检验到假设。\n'
            'invalid/inconclusive 不能写成 refutes。超时不能反驳漏洞；安装依赖/建会话可以是有效前置工作。\n'
            '分析任务：\n'
            '1. 必要前提是否真正成立（true/false/null）\n'
            '2. 输出命中了 support_if、refute_if，还是无法区分\n'
            '3. 本次是否真正完成 plan_step 的目标（不是“工具成功”）\n'
            '4. 是否包含 flag；错误时给出可执行修复建议\n\n'
            '严格输出 JSON：\n'
            '{"analysis":"详细分析","success":true,"experiment_outcome":"supports|refutes|inconclusive|invalid",'
            '"preconditions_met":true/false/null,"outcome_reason":"依据",'
            '"step_completed":true/false,"flag_found":false,"flag":"","terminate":false,"recommendations":"建议"}'
        )
        try:
            rep = self._chat_with_images(prompt, images)
        except RuntimeError as exc:
            # 分析器自身失败不构成题目假设的反证；保留为 inconclusive。
            return {'analysis': f'LLM 不可恢复错误，终止分析: {str(exc)[:300]}',
                    'success': True, 'flag_found': False, 'flag': '',
                    'terminate': True, 'recommendations': f'LLM 不可用: {str(exc)[:300]}',
                    'experiment_outcome': 'inconclusive', 'preconditions_met': None,
                    'outcome_reason': '分析器不可用，不能解释实验结果', 'step_completed': False}
        try:
            data = json.loads(rep.text)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
        return {'analysis': '分析失败', 'success': True, 'flag_found': False, 'flag': '',
                'terminate': False, 'recommendations': '',
                'experiment_outcome': 'inconclusive', 'preconditions_met': None,
                'outcome_reason': '分析输出不可解析', 'step_completed': False}

    def _review_observation_for_flag(self, observation: str) -> str:
        for cand in FLAG_RE.findall(observation or ''):
            verdict = self._review_flag(cand)
            reviewed = verdict['reviewed']
            self.board.add(
                item_type='flag_candidate',
                value=cand,
                source='AutonomousSolveLoop',
                confidence=0.9 if verdict.get('accepted') else 0.2,
                tags=['autonomous', 'flag_candidate'],
                meta=reviewed,
            )
            if verdict.get('accepted'):
                final = verdict.get('flag') or cand
                self.board.add(
                    item_type='final_flag',
                    value=final,
                    source='AutonomousSolveLoop',
                    confidence=0.98,
                    tags=['autonomous', 'final_flag'],
                    meta={},
                )
                return final
        return ''

    def _collect_images(self, observation_obj: Any) -> None:
        """从工具结果里收集图片路径，替换本轮待附图片（上限 3）。"""
        images: list[str] = []
        if isinstance(observation_obj, dict):
            result = observation_obj.get('result', observation_obj)
            if isinstance(result, dict):
                for item in result.get('images') or []:
                    if isinstance(item, dict) and item.get('path'):
                        images.append(str(item['path']))
        # 未转录的新图优先，避免旧图（已转录）占满 3 张名额把重读的新放大图挤掉
        fresh_first = ([p for p in images if p not in self._transcribed_paths]
                       + [p for p in images if p in self._transcribed_paths])
        self._pending_images = list(dict.fromkeys(fresh_first))[:3]

    def _transcribe_images(self) -> str:
        """读图转录：vision（多模态模型）→ ocr（tesseract 兜底）→ 空字符串。

        转录结果注入 observation 的 [视觉识别] 块，并记录来源供软校验使用；
        已成功转录的图片不重复读，避免每步浪费 OCR/视觉调用。
        """
        if not self._pending_images:
            return ''
        paths = list(self._pending_images)
        fresh = [p for p in paths if p not in self._transcribed_paths]
        if not fresh:
            return ''
        hint = '这是从题目文件抠出的嵌入预览图，注意 0/8、1/l、O/0 区分。'
        if self._vision_reader is not None and self._vision_reader.available():
            res = self._vision_reader.read_image_text(fresh, hint=hint)
            if res.get('ok') and res.get('text'):
                self._last_obs_source = 'vision'
                self._transcribed_paths.update(fresh)
                return '[视觉识别]\n' + str(res['text'])
        # OCR 兜底：只读第一张（主预览），失败即整体降级
        res = _ocr_image(fresh[0], scale=8)
        if res.get('ok') and res.get('text'):
            self._last_obs_source = 'ocr'
            self._transcribed_paths.update(fresh)
            return '[视觉识别]\n' + str(res['text'])
        return ''

    def _mechanical_08_check(self, candidate: str) -> str | None:
        """用像素中缝检测机械纠正 vision/OCR 的 0/8 误读（字体陷阱）。

        这是纯机械动作：逐张核对当前手头已有的预览图，任一张给出置信纠正就用
        纠正后的串。没有预览 / 字形数对不上 / 无 0/8 疑义 → 返回 None（不改动）。
        """
        for p in list(self._pending_images or []):
            try:
                res = _verify_zero_eight(p, candidate)
            except Exception:
                continue
            if res.get('ok') and res.get('corrections'):
                corrected = res.get('corrected')
                if corrected and corrected != candidate:
                    return corrected
        return None

    def _review_flag(self, candidate: str) -> dict[str, Any]:
        """软校验 flag：ok 且不可疑 → 接受；可疑 → 需 ≥2 个不同 step 读到同串才收敛。

        来源取当前观察来源；图像来源的混淆 hex flag 会标 suspicious，需重读确认。
        先用像素中缝检测机械纠正 0/8 误读（该字体的 0 实心 / 8 镂空，视觉模型
        实测确定性把 0 读成 8），纠正后的串才进入收敛计数，避免两次同错被误接受。
        返回 ``flag`` 为应提交的最终串（纠正后优先）。
        """
        reviewed = validate_flag_candidate(candidate, self.challenge, source=self._last_obs_source)
        use, corrected = candidate, None
        if reviewed.get('suspicious') and self._last_obs_source in ('vision', 'ocr'):
            corrected = self._mechanical_08_check(candidate)
            if corrected:
                use = corrected
                reviewed = validate_flag_candidate(corrected, self.challenge, source=self._last_obs_source)
        if reviewed.get('ok') and not reviewed.get('suspicious'):
            self._flag_verified = True
            return {'accepted': True, 'flag': use, 'candidate': candidate, 'reviewed': reviewed}
        if reviewed.get('suspicious'):
            seen = self._flag_sightings.setdefault(use, set())
            seen.add(self._current_step)
            if len(seen) >= 2:
                self._flag_verified = True
                return {'accepted': True, 'flag': use, 'candidate': candidate,
                        'reviewed': reviewed, 'corrected': corrected}
            return {
                'accepted': False,
                'flag': use,
                'candidate': candidate,
                'reviewed': reviewed,
                'corrected': corrected,
                'recheck': (
                    f'候选 flag 疑似来自图像的 OCR/视觉误读（{reviewed.get("suspicion_reasons")}）。'
                    '请重读嵌入预览图（extract_embedded_images 放大 8x 以上），'
                    '逐字符核对 0/8、1/l、O/0、S/5，确认后再报 flag。'
                ),
            }
        return {'accepted': False, 'flag': use, 'candidate': candidate, 'reviewed': reviewed}

    def _compact_context(self, context: dict[str, Any]) -> str:
        if not context:
            return '无上文，从题面、附件和黑板开始。'
        return json.dumps(context, ensure_ascii=False, default=str)[:4000]

    def _stringify_observation(self, obj: Any) -> str:
        if isinstance(obj, str):
            return obj
        try:
            return json.dumps(obj, ensure_ascii=False, indent=2, default=str)[:8000]
        except Exception:
            return str(obj)[:8000]

    @staticmethod
    def _tool_failed(observation_obj: Any) -> bool:
        """只判断“实验是否执行有效”，不判断题目假设真假。

        结构化 ok/error/exit_code 优先；纯文本只认行首的强失败信号，避免源码、日志或
        正常证据中出现 ``not found``/``failed`` 就把整个实验误判为无效。
        """
        if isinstance(observation_obj, dict):
            if observation_obj.get('ok') is False:
                return True
            if observation_obj.get('error'):
                return True
            if observation_obj.get('exit_code', 0) not in (0, None):
                return True
            if 'result' in observation_obj:
                return AutonomousSolveLoop._tool_failed(observation_obj.get('result'))
            return False
        if isinstance(observation_obj, list):
            return bool(observation_obj) and all(AutonomousSolveLoop._tool_failed(x)
                                                 for x in observation_obj)
        if isinstance(observation_obj, str):
            text = observation_obj.strip()
            return bool(re.search(
                r'(?im)^(traceback(?: \(most recent call last\))?|error\s*:|failed\s*:|'
                r'permission denied|command not found|file_not_found\s*:|no such file or directory)',
                text))
        return False

    # 失败类别 → 可执行出路。让失败成为状态机事件而非自然语言观察：
    # 每种类别给出明确的“下一步该做什么/不该重复什么”，避免 LLM 反复撞同一堵墙。
    @staticmethod
    def _classify_failure(tool: str, obs_text: str) -> tuple[str, str]:
        low = obs_text.lower()
        if 'tool_not_available:' in low:
            return ('missing_dependency',
                    f'[工具不可用] {tool} 的指定子工具未被发现；这不是假设失败。改用可用工具，修复环境后刷新工具清单再试。')
        if 'working_directory_not_found:' in low:
            return ('path_error', f'[目录不存在] {tool} 未执行；检查真实目录，禁止在其他目录静默重试。')
        if any(m in low for m in ('modulenotfounderror', 'no module named', 'command not found',
                                  'not installed', '未安装', 'cv2_not_available', 'importerror')):
            return ('missing_dependency',
                    f'[失败=缺依赖] {tool} 依赖的库/命令不可用。不要重试同一依赖：'
                    '改用等效工具或用 local_python 纯标准库实现（如无 cv2 用 PIL/自写解析），'
                    '或先 ctf_environment() 查已装工具再选可用的。')
        if any(m in low for m in ('missing_tool_args', 'unknown_tool_args', 'tool_not_registered',
                                  'tool_banned', '参数')):
            return ('bad_tool_args',
                    f'[失败=参数错误] {tool} 调用参数不合法。按工具签名补齐必填参数或换工具，'
                    '不要用同样的参数重试。')
        if any(m in low for m in ('file_not_found', 'no such file', 'exists": false', 'exists=false',
                                  'cannot find', 'filenotfounderror')):
            return ('path_error',
                    f'[失败=路径错误] {tool} 找不到文件。用输出里列出的真实相对路径（不要带 '
                    'E:/local-XXXX 等宿主前缀），或先 local_shell "ls -R" 确认结构。')
        if any(m in low for m in ('timeout', 'timed out')):
            return ('timeout',
                    f'[失败=超时] {tool} 执行超时。缩小规模/分批处理/降低爆破空间，'
                    '或把长任务拆成多步而不是一次跑满。')
        # ok 但没有任何有效内容
        if ('工具没有返回内容' in obs_text or '"stdout": ""' in obs_text
                or obs_text.strip() in ('', '{}')):
            return ('empty_output',
                    f'[失败=空输出] {tool} 没有产出有效信息。换更强的工具或换分析角度，'
                    '不要重复同一空手调用。')
        return ('generic_error',
                f'[失败] {tool} 未达预期。换不同类别的工具或方法（静态↔动态、提取↔验证），'
                '不要重复同一动作。')

    def _safe_float(self, value: Any, default: float) -> float:
        try:
            return float(value)
        except Exception:
            return default
