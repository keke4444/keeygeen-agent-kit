"""Pwn 方向 Agent：走 solver -> attacks 分析链。

原实现 override run() 且 solver_cls=None，导致 attacks/pwn.py 的
checksec/strings 分析、ret2libc/ROP 骨架等全部失效。
现在绑定 solver_cls，复用 BaseDomainAgent.run()。
"""
from __future__ import annotations
from .base import BaseDomainAgent
from ..solvers import PwnSolver


class PwnAgent(BaseDomainAgent):
    category = 'Pwn'
    solver_cls = PwnSolver
    agent_name = 'PwnAgent'
    tool_preferences = ['checksec', 'pwntools', 'gadget_search', 'libc_resolve', 'strings']
