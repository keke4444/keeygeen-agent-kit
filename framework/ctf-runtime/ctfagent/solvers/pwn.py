"""Pwn Solver — 调用 attacks 模块"""
from __future__ import annotations
from .base import BaseSolver, SolverResult, Step


class PwnSolver(BaseSolver):
    category = "Pwn"

    def auto(self) -> SolverResult:
        res = self.make_result()
        self.run_attacks(res)
        return res

    def guide(self) -> list[Step]:
        return [
            Step("二进制分析", "file/checksec/strings 看类型、保护、敏感字符串。",
                 command="checksec --file=<bin>; strings -n 6 <bin> | head -50"),
            Step("确定利用策略",
                 "根据保护选策略：无 Canary→溢出；无 NX→shellcode；无 PIE→固定地址；无 RELRO→GOT 覆写。",
                 "列出攻击表面与限制条件。"),
            Step("信息泄露",
                 "如果有格式化字符串或 UAF → 泄露 libc / PIE / stack 地址。",
                 "拿到泄露地址才能绕过 ASLR/PIE。"),
            Step("构建 exploit",
                 "用 pwntools 写脚本：padding → ROP 链 → getshell。",
                 command="python3 exploit.py"),
            Step("远程调试",
                 "本地测通后打远程靶机，调 offset 和 libc 版本。",
                 "拿到 flag 或 shell。"),
            Step("写 wp", "记录：类型→保护→思路→exp→flag→反思。", "wp.md 已保存"),
        ]
