"""Forensics Solver — 调用 attacks 模块"""
from __future__ import annotations
from .base import BaseSolver, SolverResult, Step


class ForensicsSolver(BaseSolver):
    category = "Forensics"

    def auto(self) -> SolverResult:
        res = self.make_result()
        self.run_attacks(res)
        return res

    def guide(self) -> list[Step]:
        return [
            Step("素材分类",
                 "pcap / 内存镜像 / 镜像盘 / 单文件隐写。"),
            Step("流量取证",
                 "Wireshark：协议分级→跟流→导出对象；keylog 解 TLS。",
                 command="tshark -r cap.pcapng -z conv,tcp"),
            Step("内存取证",
                 "volatility imageinfo→pslist→cmdscan→filescan→dumpfiles。",
                 command="vol.py -f mem.dmp imageinfo"),
            Step("磁盘取证",
                 "Autopsy/FTK Imager；删除文件恢复；浏览器历史；prefetch。"),
            Step("隐写定位",
                 "zsteg/steghide/stegsolve；最低位、Alpha 通道、PNG 块异常。"),
            Step("宏/文档分析",
                 "Office 文档用 olevba 检查宏、VBA stomping。"),
        ]
