"""ReAct 循环骨架：补充最小循环护栏，避免盲目重复。"""
from __future__ import annotations
from typing import Any
from .state import ReactStep


class ReactLoop:
    def __init__(self):
        self.steps: list[ReactStep] = []

    def record(self, **kwargs) -> ReactStep:
        step = ReactStep(step=len(self.steps) + 1, **kwargs)
        self.steps.append(step)
        return step

    def summary(self) -> list[dict[str, Any]]:
        return [s.__dict__ for s in self.steps]

    def repeated_actions(self, window: int = 3) -> list[str]:
        """返回无理由重复的“实验问题”，而不是重复使用的工具名。

        同一工具可以用于基线、处理后复测、随机性采样；这些不是空转。
        planner 明确给出 repeat_reason 时，本次复测不计入无理由重复。
        """
        recent = self.steps[-window:]
        seen: dict[str, int] = {}
        for step in recent:
            if str(getattr(step, 'repeat_reason', '') or '').strip():
                continue
            key = str(getattr(step, 'experiment_key', '') or '').strip()
            if not key:
                # 兼容旧调用方：没有实验契约时只识别完全相同的 tool/action/args。
                key = f'{step.tool}::{step.action}::{repr(sorted((step.args or {}).items()))}'.strip(':')
            if not key:
                continue
            seen[key] = seen.get(key, 0) + 1
        return [key for key, count in seen.items() if count >= 2]

    def is_stalled(self, window: int = 3) -> bool:
        """只有同一实验问题被无理由重复时才判停滞。

        progress_score 是执行前的模型自评，不能用于证伪或判断停滞；
        invalid/inconclusive 但实验问题不同，也不应被强制换工具。
        """
        recent = self.steps[-window:]
        if len(recent) < window:
            return False
        return bool(self.repeated_actions(window=window))

    def guardrail_snapshot(self) -> dict[str, Any]:
        return {
            'step_count': len(self.steps),
            'repeated_actions': self.repeated_actions(),
            'stalled': self.is_stalled(),
        }
