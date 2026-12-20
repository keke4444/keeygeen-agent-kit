"""Reverse Solver — 调用 attacks 模块"""
from __future__ import annotations
from .base import BaseSolver, SolverResult, Step


class ReverseSolver(BaseSolver):
    category = "Reverse"

    def auto(self) -> SolverResult:
        res = self.make_result()
        self.run_attacks(res)
        return res

    def guide(self) -> list[Step]:
        return [
            Step("识别架构与平台",
                 "file/strings/exiftool 看一遍；ELF/PE/APK/Pyinstaller/Electron。",
                 command="file <bin>; strings -n 8 <bin> | head -50"),
            Step("跑一遍",
                 "在沙箱里跑：看输入输出、看是否有反调试。",
                 "拿到运行时行为再决定静态/动态深度。"),
            Step("反编译",
                 "IDA / Ghidra / Binary Ninja 打开主函数，识别字符串引用、关键函数。",
                 "找到 check / verify / decode 这类函数。"),
            Step("还原算法",
                 "把核心检查函数翻译成 Python；常见是异或、加法、查表、自定义 base64。",
                 "Python 脚本能跑出 flag。"),
            Step("符号执行 / z3",
                 "如果算法复杂但有约束关系，用 angr / z3 自动求解。",
                 "适用于较短的 flag 验证逻辑。"),
            Step("脚本验证",
                 "solve/exploit.py 一行能复现。",
                 "wp.md 写出算法本质。"),
        ]
