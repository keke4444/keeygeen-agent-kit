"""ReAct 状态模型骨架"""
from __future__ import annotations
from dataclasses import dataclass, field
from typing import Any


@dataclass
class ReactStep:
    step: int
    thought: str = ''
    action: str = ''
    tool: str = ''
    args: dict[str, Any] = field(default_factory=dict)
    observation: str = ''
    # 仅保留为模型自报/UI 展示；不得再作为证伪、禁用工具或推进计划的客观依据。
    progress_score: float | None = None
    confidence: float = 0.0
    # 实验语义由工具执行后的四态分类产生，而不是执行前让 planner 自评。
    experiment_outcome: str = ''       # supports|refutes|inconclusive|invalid
    experiment_key: str = ''           # 同一实验问题的稳定键（跨工具/参数可相同）
    experiment_purpose: str = ''       # 本次实验要回答的问题
    repeat_reason: str = ''             # 有目的复测理由；非空时不计作无理由重复
