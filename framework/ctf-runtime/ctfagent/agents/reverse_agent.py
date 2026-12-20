"""Reverse 方向 Agent：走 solver -> attacks 分析链。

原实现 override run() 且 solver_cls=None，导致 attacks/reverse.py 的
文件识别/静态字符串/脱壳检测/求解脚本骨架等全部失效。
现在绑定 solver_cls，复用 BaseDomainAgent.run()。
"""
from __future__ import annotations
from .base import BaseDomainAgent
from ..solvers import ReverseSolver


class ReverseAgent(BaseDomainAgent):
    category = 'Reverse'
    solver_cls = ReverseSolver
    agent_name = 'ReverseAgent'
    tool_preferences = ['file', 'strings', 'disasm', 'logic_recover', 'base_decode']
