"""Crypto 方向 Agent：走 solver -> attacks 确定性攻击链（不再用内联简化逻辑）。

原实现 override 了 run() 且 solver_cls=None，导致 attacks/crypto.py 里的
Wiener / 小指数 / 费马 / 编码检测 / 古典 / AES / MT19937 等算法从未被调用。
现在只绑定 solver_cls，复用 BaseDomainAgent.run() 的完整链路。
"""
from __future__ import annotations
from .base import BaseDomainAgent
from ..solvers import CryptoSolver


class CryptoAgent(BaseDomainAgent):
    category = 'Crypto'
    solver_cls = CryptoSolver
    agent_name = 'CryptoAgent'
    tool_preferences = ['base_decode', 'hex_decode', 'rsa_attacks', 'number_theory']
