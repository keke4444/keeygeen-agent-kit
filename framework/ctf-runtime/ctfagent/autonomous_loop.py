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

from ..blackboard import Blackboard
from ..react.loop import ReactLoop
from ..review import validate_flag_candidate
from ..memory.step_memory import StepMemory


FLAG_RE = re.compile(r'[A-Za-z0-9_]+\{[^}\r\n]{2,200}\}')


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
    ):
        self.llm = llm
        self.work_dir = Path(work_dir)
        self.challenge = challenge
        self.recon = recon or {}
        self.tool_registry = tool_registry
        self.board = board
        self.max_steps = max_steps
        self.progress_callback = progress_callback
        self.react = ReactLoop()
        self.steps_run: list[dict[str, Any]] = []
        self.failed_attempts: dict[str, int] = {}  # 失败尝试计数，避免重复
        self.memory = StepMemory()

    def run(self, *, context: dict[str, Any] | None = None) -> dict[str, Any]:
        if not self.llm or not self.llm.available():
            return {
                'success': False,
                'flag': '',
                'summary': 'autonomous_loop skipped: LLM unavailable',
                'steps_run': [],
                'react_steps': [],
            }

        self.context = context or {}
        last_observation = self._compact_context(self.context)
        final_flag = ''
        stop_reason = ''

        for step_no in range(1, self.max_steps + 1):
            if self.react.is_stalled(window=3):
                self.board.add(
                    item_type='stalled',
                    value=self.react.guardrail_snapshot(),
                    source='AutonomousSolveLoop',
                    confidence=0.8,
                    tags=['react', 'guardrail'],
                    meta={},
                )
                last_observation += '\n[guardrail] 最近动作重复或无进展，请换方向，不要重复同一工具。'

            plan = self._ask_next_action(step_no, last_observation)
            action = str(plan.get('action') or '').strip()
            thought = str(plan.get('thought') or plan.get('why') or '').strip()
            tool = str(plan.get('tool') or '').strip()
            args = plan.get('args') if isinstance(plan.get('args'), dict) else {}
            progress_score = self._safe_float(plan.get('progress_score'), 0.0)
            confidence = self._safe_float(plan.get('confidence'), 0.0)

            if action in ('stop', 'done') or tool in ('stop', 'done'):
                stop_reason = thought or str(plan.get('reason') or 'LLM stopped')
                self._record_step(step_no, thought, 'stop', tool, args, stop_reason, progress_score, confidence)
                break

            if action == 'flag' or tool == 'flag':
                candidate = str(plan.get('flag') or args.get('flag') or '').strip()
                if not candidate and isinstance(plan.get('value'), str):
                    candidate = str(plan.get('value')).strip()
                reviewed = validate_flag_candidate(candidate, self.challenge)
                self._record_step(step_no, thought, 'flag', 'flag', {'flag': candidate}, json.dumps(reviewed, ensure_ascii=False), progress_score, confidence)
                if reviewed.get('ok'):
                    final_flag = candidate
                    break
                last_observation = f'候选 flag 未通过 review: {reviewed}'
                continue

            if not tool:
                observation = '计划缺少 tool 字段，必须选择一个共享工具。'
                self._record_step(step_no, thought, 'invalid', tool, args, observation, 0.0, confidence)
                last_observation = observation
                continue

            observation_obj = self._run_tool(tool, args)
            observation = self._stringify_observation(observation_obj)
            self._record_step(step_no, thought, 'tool', tool, args, observation, progress_score, confidence)

            # 跟踪失败尝试
            if self._tool_failed(observation_obj):
                fail_key = f'{tool}:{json.dumps(args, sort_keys=True, default=str)[:120]}'
                self.failed_attempts[fail_key] = self.failed_attempts.get(fail_key, 0) + 1
                # 注入自纠错提示
                if self.failed_attempts[fail_key] >= 2:
                    last_observation = observation[:2000] + f'\n\n[系统提示] 工具 {tool} 已重复失败 {self.failed_attempts[fail_key]} 次，请换不同方法或工具。'
                else:
                    last_observation = observation[:2500]
            else:
                last_observation = observation[:2500]

            found = self._review_observation_for_flag(observation)
            if found:
                final_flag = found
                break

            # LLM 分析当前步骤结果
            analysis = self._analyze_step(thought, tool, args, observation)
            self.memory.add_step(thought, tool, args, observation, analysis)

            # 检查是否需要压缩记忆
            if self.memory.should_compress():
                self.memory.compress(llm=self.llm)

            if analysis.get('flag_found') and analysis.get('flag'):
                reviewed = validate_flag_candidate(str(analysis['flag']), self.challenge)
                if reviewed.get('ok'):
                    final_flag = str(analysis['flag'])
                    break
                last_observation += f'\n[分析] 候选 flag 未通过 review: {reviewed}'
            elif analysis.get('terminate'):
                stop_reason = f'LLM 分析建议终止: {analysis.get("recommendations", "")}'
                break
            elif not analysis.get('success', True):
                # 注入失败分析到下一步的观察中
                last_observation += f'\n[上一步分析] {analysis.get("analysis", "")[:300]}'
                if analysis.get('recommendations'):
                    last_observation += f'\n[建议] {analysis.get("recommendations", "")[:300]}'
                last_observation = last_observation[:2800]

        success = bool(final_flag)
        summary = 'autonomous_loop found reviewed flag' if success else (stop_reason or 'autonomous_loop exhausted without reviewed flag')
        return {
            'success': success,
            'flag': final_flag,
            'summary': summary,
            'steps_run': self.steps_run,
            'react_steps': self.react.summary(),
        }

    def _ask_next_action(self, step_no: int, last_observation: str) -> dict[str, Any]:
        prompt = self._build_prompt(step_no, last_observation)
        rep = self.llm.chat(prompt, json_mode=True)
        text = (rep.text or '').strip()
        if text.startswith('(LLM 调用失败') or text.startswith('(LLM 未配置'):
            return {'action': 'llm_unavailable', 'thought': text}
        try:
            data = json.loads(text)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
        m = re.search(r'\{[\s\S]*\}', text)
        if m:
            try:
                data = json.loads(m.group(0))
                if isinstance(data, dict):
                    return data
            except Exception:
                pass
        return {'action': 'planner_error', 'thought': f'LLM 输出无法解析为 JSON: {text[:200]}'}

    def _build_prompt(self, step_no: int, last_observation: str) -> str:
        board_items = self.board.all()[-30:]
        available_tools = self.tool_registry.names() if self.tool_registry else []
        attachments = []
        att_dir = self.work_dir / 'attachments'
        if att_dir.exists():
            attachments = [str(p.relative_to(self.work_dir)) for p in att_dir.rglob('*') if p.is_file()][:50]
        skills_block = ''
        if self.context and self.context.get('_skills_text'):
            skills_block = f'\n领域专业知识：\n{self.context["_skills_text"][:3000]}\n\n'
        operator_prompt = str(self.challenge.get('operator_prompt') or '').strip()
        operator_block = f'操作员补充指令（应优先遵循）：\n{operator_prompt[:3000]}\n\n' if operator_prompt else ''
        return (
            '你是 KeeYGeeN CTF Agent 的自主解题循环。你的任务不是聊天，而是自己决定下一步并调用共享工具。\n'
            '必须遵循：观察 -> 假设 -> 行动 -> 观察 -> 反思。不要重复已失败动作。\n'
            '如果发现 flag，必须先作为候选输出，系统会 review；不要把猜测当 final。\n\n'
            + skills_block +
            operator_block +
            f'题目信息:\n{json.dumps(self.challenge, ensure_ascii=False, indent=2)[:3000]}\n\n'
            f'侦察信息:\n{json.dumps(self.recon, ensure_ascii=False, indent=2)[:2000]}\n\n'
            f'历史记忆摘要:\n{self.memory.get_summary()[:3000]}\n\n'
            f'附件列表 work_dir 相对路径:\n{json.dumps(attachments, ensure_ascii=False, indent=2)}\n\n'
            f'黑板最近线索:\n{json.dumps(board_items, ensure_ascii=False, indent=2, default=str)[:5000]}\n\n'
            f'上一步观察:\n{last_observation[:3000]}\n\n'
            f'可用共享工具: {", ".join(available_tools)}\n'
            + self.tool_registry.format_for_prompt()[:2500] +
            '\n常用 args 示例：inspect_file {"path":"attachments/a.png"}; strings {"path":"attachments/a.bin"}; '
            'base_decode {"text":"..."}; qr_decode {"path":"attachments/a.png"}; http_recon {"url":"http://..."}; '
            'local_python {"code":"print(1)"}; local_shell {"command":"ls -la"}.\n\n'
            f'这是第 {step_no}/{self.max_steps} 步。严格输出 JSON，不要 Markdown，不要额外文字。格式:\n'
            '{"thought":"为什么这一步最有价值","action":"tool|flag|stop","tool":"工具名","args":{},"progress_score":0.0,"confidence":0.0}\n'
            '当 action=flag 时输出 {"action":"flag","flag":"xxx{...}","thought":"证据"}。'
        )

    def _run_tool(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        if not self.tool_registry:
            return {'ok': False, 'error': 'tool_registry_missing', 'result': None}
        fixed_args = self._normalize_tool_args(tool, args)
        return self.tool_registry.run(tool, **fixed_args)

    def _normalize_tool_args(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        out = dict(args or {})
        for key in ('path', 'file'):
            if key in out and isinstance(out[key], str):
                p = Path(out[key])
                if not p.is_absolute():
                    out[key] = str(self.work_dir / p)
        if tool in ('local_shell', 'execute_shell_command') and 'cmd' in out and 'command' not in out:
            out['command'] = out.pop('cmd')
        if tool in ('local_python', 'execute_python_code') and 'content' not in out and 'code' in out:
            out['content'] = out.get('code')
        return out

    def _record_step(self, step_no: int, thought: str, action: str, tool: str, args: dict[str, Any], observation: str, progress_score: float, confidence: float) -> None:
        title = f'autonomous step {step_no}: {action} {tool}'.strip()
        output = f'thought={thought}\\nargs={json.dumps(args, ensure_ascii=False, default=str)}\\nobservation={observation[:3500]}'
        self.steps_run.append({'title': title, 'output': output[:4000]})
        self.react.record(
            thought=thought,
            action=action,
            tool=tool,
            args=args,
            observation=observation[:2000],
            progress_score=progress_score,
            confidence=confidence,
        )
        self.board.add(
            item_type='autonomous_step',
            value={'step': step_no, 'thought': thought, 'action': action, 'tool': tool, 'args': args, 'observation': observation[:2000]},
            source='AutonomousSolveLoop',
            confidence=max(0.1, min(1.0, confidence or 0.5)),
            tags=['autonomous', action, tool] if tool else ['autonomous', action],
            meta={'progress_score': progress_score},
        )
        if self.progress_callback:
            try:
                self.progress_callback(title, observation[:300])
            except Exception:
                pass

    def _analyze_step(self, thought: str, tool: str, args: dict[str, Any], observation: str) -> dict[str, Any]:
        """调用 LLM 分析当前步骤的执行结果。

        返回: {analysis, success, flag_found, flag, terminate, recommendations}
        """
        if not self.llm or not self.llm.available():
            return {'analysis': 'LLM 不可用，跳过分析', 'success': True, 'flag_found': False, 'flag': '', 'terminate': False, 'recommendations': ''}

        prompt = (
            '你是一个专业的 CTF 安全专家，正在分析解题过程中的命令输出。\n'
            f'题目信息：{json.dumps(self.challenge, ensure_ascii=False, default=str)[:2000]}\n\n'
            f'执行思路：{thought[:500]}\n'
            f'工具调用：{tool}({json.dumps(args, ensure_ascii=False, default=str)[:500]})\n'
            f'命令输出：{observation[:3000]}\n\n'
            '分析任务：\n'
            '1. 分析输出是否包含解题线索或错误信息\n'
            '2. 检查工具调用是否达到预期效果\n'
            '3. 判断当前步骤是否成功完成预期目标\n'
            '4. 建议是否需要提前终止解题（连续失败/思路完全错误）\n'
            '5. 判断输出中是否包含 flag\n'
            '6. 如果发现错误，请给出修改建议\n\n'
            '严格输出 JSON：\n'
            '{"analysis":"详细分析","success":true/false,"flag_found":true/false,"flag":"flag字符串（如找到）","terminate":false,"recommendations":"具体建议"}'
        )
        try:
            rep = self.llm.chat(prompt, json_mode=True)
            data = json.loads(rep.text)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
        return {'analysis': '分析失败', 'success': True, 'flag_found': False, 'flag': '', 'terminate': False, 'recommendations': ''}

    def _review_observation_for_flag(self, observation: str) -> str:
        for cand in FLAG_RE.findall(observation or ''):
            reviewed = validate_flag_candidate(cand, self.challenge)
            self.board.add(
                item_type='flag_candidate',
                value=cand,
                source='AutonomousSolveLoop',
                confidence=0.9 if reviewed.get('ok') else 0.2,
                tags=['autonomous', 'flag_candidate'],
                meta=reviewed,
            )
            if reviewed.get('ok'):
                self.board.add(
                    item_type='final_flag',
                    value=cand,
                    source='AutonomousSolveLoop',
                    confidence=0.98,
                    tags=['autonomous', 'final_flag'],
                    meta={},
                )
                return cand
        return ''

    def _compact_context(self, context: dict[str, Any]) -> str:
        if not context:
            return '无上文，从题面、附件和黑板开始。'
        return json.dumps(context, ensure_ascii=False, default=str)[:4000]

    def _stringify_observation(self, obj: Any) -> str:
        if isinstance(obj, str):
            return obj
        try:
            return json.dumps(obj, ensure_ascii=False, indent=2, default=str)[:4000]
        except Exception:
            return str(obj)[:4000]

    @staticmethod
    def _tool_failed(observation_obj: Any) -> bool:
        """判断工具执行是否失败。"""
        if isinstance(observation_obj, dict):
            if observation_obj.get('ok') is False:
                return True
            if observation_obj.get('error'):
                return True
            if observation_obj.get('exit_code', 0) != 0:
                return True
        if isinstance(observation_obj, str):
            low = observation_obj.lower()
            fail_markers = ['traceback', 'error:', 'failed', 'permission denied', 'not found', 'no such file']
            return any(m in low for m in fail_markers)
        return False

    def _safe_float(self, value: Any, default: float) -> float:
        try:
            return float(value)
        except Exception:
            return default
