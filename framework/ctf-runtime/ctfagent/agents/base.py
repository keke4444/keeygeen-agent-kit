"""五个方向 Agent 的基类"""
from __future__ import annotations
from pathlib import Path
from typing import Any, Callable
from dataclasses import asdict

from ..blackboard import Blackboard
from ..review import validate_flag_candidate


class BaseDomainAgent:
    category = 'Misc'
    solver_cls = None
    agent_name = 'BaseDomainAgent'
    tool_preferences: list[str] = []

    def __init__(self, *, llm, work_dir: Path, challenge: dict[str, Any],
                 recon: dict[str, Any] | None = None,
                 tools_cfg: dict[str, str] | None = None,
                 tool_registry=None,
                 step_hook: Callable[[int], dict[str, Any]] | None = None,
                 progress_callback: Callable[[str, str], None] | None = None):
        self.llm = llm
        self.work_dir = Path(work_dir)
        self.challenge = challenge
        self.recon = recon or {}
        self.tools_cfg = tools_cfg or {}
        self.tool_registry = tool_registry
        self.blackboard = Blackboard(self.work_dir)
        self.step_hook = step_hook
        self.progress_callback = progress_callback

    def run(self) -> dict[str, Any]:
        if not self.solver_cls:
            return {'steps_run': [], 'flag': '', 'success': False, 'summary': 'solver 未绑定'}
        self.blackboard.add(
            item_type='agent_preferences',
            value=self.tool_preferences,
            source=self.agent_name,
            confidence=1.0,
            tags=['tool_preferences', self.category.lower()],
            meta={},
        )
        operator_prompt = str(self.challenge.get('operator_prompt') or '').strip()
        if operator_prompt:
            self.blackboard.add(
                item_type='operator_instruction',
                value=operator_prompt,
                source='Operator',
                confidence=1.0,
                tags=['operator', 'instruction'],
                meta={},
            )
        # Hermes 方法卡：同类题成功套路写入黑板，供复盘/接管报告参考
        methods = self.challenge.get('_hermes_methods')
        if methods:
            self.blackboard.add(
                item_type='hermes_method',
                value=[
                    f"{c.get('challenge_name', '')}: {' → '.join(c.get('tools_used', [])[:6])}"
                    for c in methods[:3]
                ],
                source='Hermes',
                confidence=0.9,
                tags=['hermes', 'method', self.category.lower()],
                meta={},
            )
        solver = self.solver_cls(
            llm=self.llm,
            work_dir=self.work_dir,
            challenge=self.challenge,
            recon=self.recon,
            tools_cfg=self.tools_cfg,
        )
        if self.step_hook is not None and hasattr(solver, 'attach_step_hook'):
            solver.attach_step_hook(self.step_hook)
        # 关键：progress 回调必须在 auto() 之前 attach 到 solver，
        # 否则 solver 内部每步 add() 触发的进度事件全部丢失（推理流静默/像卡死）。
        if self.progress_callback is not None and hasattr(solver, 'attach_progress_callback'):
            solver.attach_progress_callback(self.progress_callback)
        result = solver.auto()
        # 兜底：部分 solver 的 result 可能单独创建，double-attach 幂等
        if self.progress_callback is not None and hasattr(result, 'attach_progress_callback'):
            result.attach_progress_callback(self.progress_callback)
        # 只序列化公开字段：排除 _progress_cb 等回调，避免 json.dumps 失败
        payload = {k: v for k, v in asdict(result).items() if not k.startswith('_')}

        # 透传阈值中断信号
        if getattr(result, 'stop_due_threshold', False):
            payload['stopped_by_threshold'] = True
            payload['threshold_state'] = getattr(result, 'threshold_state', {})

        # 写黑板：步骤 + 候选 flag
        for s in payload.get('steps_run', []):
            self.blackboard.add(
                item_type='step_output',
                value=s.get('output', ''),
                source=self.agent_name,
                confidence=0.4,
                tags=[self.category.lower()],
                meta={'title': s.get('title', '')},
            )
        if payload.get('flag'):
            check = validate_flag_candidate(payload['flag'], self.challenge)
            self.blackboard.add(
                item_type='flag_candidate',
                value=payload['flag'],
                source=self.agent_name,
                confidence=0.9 if check['ok'] else 0.2,
                tags=[self.category.lower(), 'flag_candidate'],
                meta=check,
            )
            if not check['ok']:
                payload['success'] = False
                payload['summary'] = f"候选值 {payload['flag']!r} 未通过 review: {check['reason']}"
                payload['flag'] = ''
            else:
                self.blackboard.add(
                    item_type='final_flag',
                    value=payload['flag'],
                    source=self.agent_name,
                    confidence=0.99,
                    tags=[self.category.lower(), 'final_flag'],
                    meta={},
                )
        return payload
