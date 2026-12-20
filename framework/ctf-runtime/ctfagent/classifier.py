"""题目方向分类"""
from __future__ import annotations
from typing import Iterable

CANON = ["Web", "Pwn", "Reverse", "Crypto", "Misc", "Forensics"]

DEFAULT_ALIASES = {
    "web": "Web", "webex": "Web", "web exploitation": "Web",
    "pwn": "Pwn", "binary": "Pwn", "binary exploitation": "Pwn",
    "re": "Reverse", "rev": "Reverse", "reverse": "Reverse",
    "reverse engineering": "Reverse", "mobile": "Reverse",
    "crypto": "Crypto", "cryptography": "Crypto",
    "misc": "Misc", "osint": "Misc", "blockchain": "Misc",
    "ppc": "Misc", "programming": "Misc",
    "forensics": "Forensics", "forensic": "Forensics", "stego": "Forensics",
}

KEYWORDS = {
    "Web": ["sql", "xss", "ssrf", "rce", "lfi", "rfi", "jwt", "http", "flask",
            "php", "node", "spring", "django", "nginx", "apache", "deserialize"],
    "Pwn": ["overflow", "rop", "heap", "format string", "pwn", "shellcode",
            "canary", "got", "plt", "libc"],
    "Reverse": ["reverse", "elf", "pe", "apk", "android", "decompile", "ida",
                "ghidra", "obfuscat"],
    "Crypto": ["rsa", "aes", "des", "ecc", "lfsr", "lattice", "discrete log",
               "elgamal", "diffie", "padding oracle"],
    "Forensics": ["pcap", "memory dump", "wireshark", "volatility", "stego",
                  "lsb", "carving", "exif"],
    "Misc": ["qr", "binary search", "puzzle", "trivia", "osint"],
}


def classify(category: str | None, name: str = "", description: str = "",
             extra_aliases: dict[str, str] | None = None) -> str:
    """返回 CANON 之一。优先用平台 category，其次关键词。"""
    aliases = {**DEFAULT_ALIASES}
    if extra_aliases:
        aliases.update({k.lower(): v for k, v in extra_aliases.items()})

    if category:
        c = category.strip().lower()
        if c in aliases:
            return aliases[c]
        for canon in CANON:
            if c == canon.lower():
                return canon

    text = f"{name} {description}".lower()
    scores: dict[str, int] = {c: 0 for c in CANON}
    for canon, kws in KEYWORDS.items():
        for kw in kws:
            if kw in text:
                scores[canon] += 1
    best = max(scores.items(), key=lambda x: x[1])
    if best[1] > 0:
        return best[0]
    return "Misc"


def safe_slug(name: str) -> str:
    """文件系统安全的 slug"""
    bad = '<>:"/\\|?*'
    out = "".join(("_" if c in bad else c) for c in name).strip()
    out = out.replace(" ", "_")
    return out or "unnamed"
