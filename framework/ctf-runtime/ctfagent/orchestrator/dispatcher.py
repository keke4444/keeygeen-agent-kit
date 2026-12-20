"""调度器：按题目方向选择对应子 Agent"""
from __future__ import annotations
from ..agents import (
    WebAgent, CryptoAgent, MiscAgent, ReverseAgent, PwnAgent, ForensicsAgent,
)


class Dispatcher:
    MAP = {
        'Web': WebAgent,
        'Crypto': CryptoAgent,
        'Misc': MiscAgent,
        'Reverse': ReverseAgent,
        'Pwn': PwnAgent,
        'Forensics': ForensicsAgent,
    }

    def pick(self, category: str):
        return self.MAP.get(category, MiscAgent)
