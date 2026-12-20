"""Crypto Solver — 调用 attacks 模块"""
from __future__ import annotations
from .base import BaseSolver, SolverResult, Step


class CryptoSolver(BaseSolver):
    category = "Crypto"

    def auto(self) -> SolverResult:
        res = self.make_result()
        self.run_attacks(res)
        return res

    def guide(self) -> list[Step]:
        return [
            Step("识别密文形式", "看长度、字符集、是否有 ==、是否有 0x、是否分组。", "判断是 base 系列 / hex / 古典 / 现代。"),
            Step("古典优先", "凯撒、维吉尼亚、栅栏、Atbash、培根，几秒钟能排除。"),
            Step("RSA 检查 (n, e, c)", "同 n 不同 e 看共模；同 e 不同 n 看 Håstad；e 极小看立方根；n 接近平方看费马；维纳条件 d<n^0.25。"),
            Step("分组对称", "AES/DES：模式（ECB 重复块、CBC padding oracle、GCM nonce 重用）。"),
            Step("LCG / MT19937", "LCG：已知连续状态恢复参数；MT19937：624 个 32 位输出恢复完整状态。"),
            Step("脚本化", "用 pycryptodome / sympy / gmpy2 / sage 写最短脚本。"),
        ]
