"""Forensics 方向 Agent：走 solver -> attacks 分析链。

此前 dispatcher 没有 Forensics 条目，Forensics 题会 fallback 到 MiscAgent，
导致 attacks/forensics.py 的全局扫查/pcap/隐写/内存/磁盘取证全部失效。
现在绑定 solver_cls，复用 BaseDomainAgent.run()。
"""
from __future__ import annotations
from .base import BaseDomainAgent
from ..solvers import ForensicsSolver


class ForensicsAgent(BaseDomainAgent):
    category = 'Forensics'
    solver_cls = ForensicsSolver
    agent_name = 'ForensicsAgent'
    tool_preferences = ['file', 'strings', 'binwalk', 'zsteg', 'tshark', 'volatility']
