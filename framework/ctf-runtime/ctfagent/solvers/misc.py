"""Misc Solver — 调用 attacks 模块"""
from __future__ import annotations
from .base import BaseSolver, SolverResult, Step


class MiscSolver(BaseSolver):
    category = "Misc"

    def auto(self) -> SolverResult:
        res = self.make_result()
        self.run_attacks(res)
        return res

    def guide(self) -> list[Step]:
        return [
            Step("先跑基础扫描", "strings/file 看一遍；hex/base64/url 解码试一遍。"),
            Step("交互式服务", "nc 连接看 banner，发送常见 payload 探响应。",
                 command="nc <host> <port>"),
            Step("图片/QR 码", "如果是图片→zsteg/steghide/QR 解码。",
                 command="zbarimg <img>; zsteg <img>"),
            Step("Esolang/代码", "Brainfuck/Ook!/Piet 等直接运行/翻译。"),
            Step("自动化解题脚本", "写 Python 脚本自动化与服务器交互。"),
        ]
