"""Solver 基类 + 通用结构"""
from __future__ import annotations
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable
import json
import logging
import re

logger = logging.getLogger("ctfagent.solvers")


FLAG_RE = re.compile(
    r"(flag|FLAG|ctf|CTF|key)\{[^}\s]{2,200}\}|"
    r"[a-zA-Z0-9_]+\{[A-Za-z0-9_\-!@#$%^&*+=:.,/]{4,200}\}"
)


@dataclass
class Step:
    title: str
    detail: str = ""
    expected: str = ""
    command: str = ""
    notes: list[str] = field(default_factory=list)


@dataclass
class SolverResult:
    steps_run: list[dict[str, Any]] = field(default_factory=list)
    artifacts: list[str] = field(default_factory=list)
    flag: str = ""
    success: bool = False
    summary: str = ""
    stop_due_threshold: bool = False
    threshold_state: dict[str, Any] = field(default_factory=dict)
    # 注意：_progress_cb 不能是 dataclass field——asdict() 会递归 deepcopy 每个 field，
    # 而 progress_callback 常是 bound method（如 hermes.emit_step），deepcopy 会连其
    # __self__（Hermes 含 threading.Lock）一起复制 → "cannot pickle '_thread.lock'"。
    # 与 _step_hook 一样放 __post_init__ 作为普通实例属性，asdict 天然跳过。

    def __post_init__(self):
        self._step_hook = None
        self._progress_cb = None

    def attach_step_hook(self, hook):
        self._step_hook = hook

    def attach_progress_callback(self, cb):
        self._progress_cb = cb

    def add(self, title: str, output: str = "", artifact: Path | None = None):
        from ..execution_context import current_run_id
        import hashlib, uuid
        step = {"title": title, "output": output[:4000], "run_id": current_run_id(),
                "sha256": hashlib.sha256(str(output).encode()).hexdigest()}
        evidence_dir = getattr(self, '_evidence_dir', None)
        if evidence_dir is not None:
            evidence_dir.mkdir(parents=True, exist_ok=True)
            path = evidence_dir / ('step-' + uuid.uuid4().hex + '.txt')
            path.write_text(str(output), encoding='utf-8')
            step['raw_path'] = str(path)
        self.steps_run.append(step)
        if artifact:
            self.artifacts.append(str(artifact))
        m = FLAG_RE.search(output)
        from ..review import validate_flag_candidate
        if m and not self.flag and not any(k in title.lower() for k in ('llm_analysis', 'planner')) and validate_flag_candidate(m.group(0), {}).get('ok'):
            self.flag = m.group(0)
            self.success = True
        # 阈值 hook
        hook = getattr(self, "_step_hook", None)
        if callable(hook):
            try:
                state = hook(len(self.steps_run))
                if state and state.get('level') != 'normal':
                    self.stop_due_threshold = True
                    self.threshold_state = state
            except Exception:
                pass
        # 进度回调 → 前端实时可见（结构化：thought/tool/summary/observation）
        cb = getattr(self, "_progress_cb", None)
        if callable(cb):
            try:
                first_line = next((ln.strip() for ln in str(output or '').splitlines() if ln.strip()), '')[:120]
                payload = json.dumps({
                    'event_id': f'step:{title}',
                    'thought': f'完成步骤：{title}',
                    'action': 'tool',
                    'tool': title,
                    'summary': first_line or '完成',
                    'observation': str(output or '')[:800],
                    'stage': 'solve',
                }, ensure_ascii=False)
                cb(title, payload)
            except Exception:
                pass

    def emit(self, title: str, text: str) -> None:
        """推一条中间状态（如"执行中"），不写 steps_run。"""
        cb = getattr(self, "_progress_cb", None)
        if callable(cb):
            try:
                cb(title, text)
            except Exception:
                pass

    def should_stop(self) -> bool:
        return bool(self.stop_due_threshold)


class BaseSolver:
    category: str = "Misc"

    def __init__(self, llm, work_dir: Path, challenge: dict[str, Any],
                 recon: dict[str, Any] | None = None,
                 tools_cfg: dict[str, str] | None = None):
        self.llm = llm
        self.work_dir = Path(work_dir)
        self.challenge = challenge
        self.recon = recon or {}
        self.tools_cfg = tools_cfg or {}
        self._step_hook = None
        self._progress_cb = None
        self.rag_hits = self._load_rag_hits()

    def attach_step_hook(self, hook):
        self._step_hook = hook

    def attach_progress_callback(self, cb):
        self._progress_cb = cb

    def make_result(self) -> SolverResult:
        result = SolverResult()
        result._evidence_dir = self.work_dir / 'outputs' / 'evidence'
        if self._step_hook is not None:
            result.attach_step_hook(self._step_hook)
        if self._progress_cb is not None:
            result.attach_progress_callback(self._progress_cb)
        return result

    def _get_attacker(self):
        """懒加载对应方向的攻击器（使用新的 attacks 模块）"""
        if not hasattr(self, "_attacker_obj") or self._attacker_obj is None:
            from ..attacks import get_attacker
            self._attacker_obj = get_attacker(
                self.category,
                work_dir=self.work_dir,
                llm=self.llm,
                tools_cfg=self.tools_cfg,
                challenge=self.challenge,
            )
            self._attacker_obj.set_attachments(self.attachments())
        return self._attacker_obj

    def run_attacks(self, result: SolverResult) -> bool:
        """运行攻击器，将结果填入 SolverResult。返回是否找到 flag"""
        try:
            attacker = self._get_attacker()
        except Exception as e:
            logger.warning(f"初始化攻击器失败: {e}")
            return False

        try:
            plans = attacker.analyze(self.challenge, self.recon, self.rag_hits)
        except Exception as e:
            logger.warning(f"攻击分析失败: {e}")
            return False

        for plan in plans:
            if result.flag:
                break
            if result.should_stop():
                break
            # P2: 任务取消——攻击计划边界退出
            from ..jobs import cancelled
            if cancelled():
                result.summary = '任务已取消（用户删除）'
                break
            # 长计划执行前先推"进行中"，避免界面长时间静默（观感像卡死）
            result.emit(
                f'执行攻击计划 {plan.name}',
                json.dumps({
                    'thought': f'开始执行攻击计划：{plan.name}',
                    'action': 'tool',
                    'tool': plan.name,
                    'summary': f'⏳ 正在执行 {plan.name} …',
                    'observation': '',
                    'stage': 'solve',
                }, ensure_ascii=False),
            )
            try:
                attack_res = attacker.execute(plan)
                if attack_res.output:
                    result.add(attack_res.plan_name, attack_res.output)
                if attack_res.flag:
                    result.flag = attack_res.flag
                    result.success = True
                    result.summary = f"通过 {attack_res.plan_name} 找到 flag!"
                    return True
            except Exception as e:
                logger.warning(f"攻击 {plan.name} 失败: {e}")
                result.add(plan.name, f"错误: {e}")

        if not result.flag and not result.summary:
            result.summary = f"{self.category} 方向攻击完成，未自动找到 flag。建议人工分析。"
        return bool(result.flag)

    def attachments(self) -> list[Path]:
        a_dir = self.work_dir / "attachments"
        return sorted([p for p in a_dir.glob("**/*") if p.is_file()]) if a_dir.exists() else []

    def scan_for_flag(self, text: str) -> str:
        m = FLAG_RE.search(text or "")
        return m.group(0) if m else ""

    def _load_rag_hits(self) -> list[dict[str, Any]]:
        board_path = self.work_dir / 'blackboard.json'
        if not board_path.exists():
            return []
        try:
            data = json.loads(board_path.read_text(encoding='utf-8'))
        except Exception:
            return []
        items = data.get('items', []) if isinstance(data, dict) else []
        hits = []
        for item in items:
            if isinstance(item, dict) and item.get('type') == 'rag_hit':
                value = item.get('value')
                if isinstance(value, dict):
                    hits.append(value)
        return hits

    def rag_summary(self, limit: int = 4) -> str:
        chunks = []
        for hit in self.rag_hits[:limit]:
            chunks.append(
                f"- [{hit.get('source','')}] {hit.get('title','')}: {hit.get('summary','')} | tool_hints={','.join(hit.get('tool_hints', []))}"
            )
        return '\n'.join(chunks)
