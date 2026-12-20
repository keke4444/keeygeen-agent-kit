"""
attacks — 全方向 CTF 攻击模块

每个方向有独立的攻击类，继承 BaseAttacker。
统一接口:
    analyze(challenge, recon) → list[AttackPlan]
    execute(plan, timeout) → AttackResult
"""

from .base import BaseAttacker, AttackPlan, AttackResult, FLAG_RE
from .web import WebAttacker
from .pwn import PwnAttacker
from .reverse import ReverseAttacker
from .crypto import CryptoAttacker
from .forensics import ForensicsAttacker
from .misc import MiscAttacker


def get_attacker(category: str, **kwargs) -> BaseAttacker:
    mapping = {
        "Web": WebAttacker,
        "Pwn": PwnAttacker,
        "Reverse": ReverseAttacker,
        "Crypto": CryptoAttacker,
        "Forensics": ForensicsAttacker,
        "Misc": MiscAttacker,
    }
    cls = mapping.get(category, MiscAttacker)
    return cls(**kwargs)


__all__ = [
    "BaseAttacker", "AttackPlan", "AttackResult", "FLAG_RE",
    "get_attacker",
    "WebAttacker", "PwnAttacker", "ReverseAttacker",
    "CryptoAttacker", "ForensicsAttacker", "MiscAttacker",
]
