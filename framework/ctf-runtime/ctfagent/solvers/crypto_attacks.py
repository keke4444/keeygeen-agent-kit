"""真实的 Crypto 攻击算法集合（Agent 自动模式调用）"""
from __future__ import annotations
from math import gcd, isqrt
from typing import Iterable
import re


# -----------------------------------------------------------------
# 工具
# -----------------------------------------------------------------
def egcd(a: int, b: int) -> tuple[int, int, int]:
    if b == 0:
        return a, 1, 0
    g, x, y = egcd(b, a % b)
    return g, y, x - (a // b) * y


def modinv(a: int, m: int) -> int:
    g, x, _ = egcd(a % m, m)
    if g != 1:
        raise ValueError("no modular inverse")
    return x % m


def iroot(x: int, n: int) -> tuple[int, bool]:
    """整数 n 次根；返回 (root, exact)"""
    if x < 0:
        return 0, False
    if x == 0:
        return 0, True
    # 二分
    lo, hi = 1, 1 << ((x.bit_length() + n - 1) // n + 2)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if mid ** n <= x:
            lo = mid
        else:
            hi = mid - 1
    return lo, lo ** n == x


def long_to_bytes(n: int) -> bytes:
    if n <= 0:
        return b""
    blen = (n.bit_length() + 7) // 8
    return n.to_bytes(blen, "big")


def crt(rems: list[int], mods: list[int]) -> tuple[int, int]:
    """中国剩余定理。返回 (x, M)"""
    M = 1
    for m in mods:
        M *= m
    x = 0
    for r, m in zip(rems, mods):
        Mi = M // m
        x = (x + r * Mi * modinv(Mi, m)) % M
    return x, M


# -----------------------------------------------------------------
# 1) 共模攻击：同 n，两 e 互素
# -----------------------------------------------------------------
def common_modulus_attack(n: int, e1: int, e2: int, c1: int, c2: int) -> bytes | None:
    g, s, t = egcd(e1, e2)
    if g != 1:
        return None
    if s < 0:
        c1 = modinv(c1, n)
        s = -s
    if t < 0:
        c2 = modinv(c2, n)
        t = -t
    m = (pow(c1, s, n) * pow(c2, t, n)) % n
    return long_to_bytes(m)


# -----------------------------------------------------------------
# 2) Håstad 广播攻击：同 e，多 n
# -----------------------------------------------------------------
def hastad_broadcast(pairs: list[tuple[int, int]], e: int) -> bytes | None:
    """pairs = [(n_i, c_i)]; len(pairs) >= e"""
    if len(pairs) < e:
        return None
    cs = [c for _, c in pairs[:e]]
    ns = [n for n, _ in pairs[:e]]
    x, _ = crt(cs, ns)
    m, ok = iroot(x, e)
    if not ok:
        return None
    return long_to_bytes(m)


# -----------------------------------------------------------------
# 3) LCG 还原参数 + keystream
# -----------------------------------------------------------------
def lcg_recover(states: list[int], m: int) -> tuple[int, int] | None:
    """从 >=3 连续 state 还原 (a, c)"""
    if len(states) < 3:
        return None
    s0, s1, s2 = states[0], states[1], states[2]
    d1 = (s1 - s0) % m
    d2 = (s2 - s1) % m
    try:
        a = (d2 * modinv(d1, m)) % m
    except ValueError:
        return None
    c = (s1 - a * s0) % m
    # 验证
    for i in range(2, len(states)):
        nxt = (a * states[i - 1] + c) % m
        if nxt != states[i]:
            return None
    return a, c


def lcg_keystream_decrypt(ciphertext: bytes, *, m: int, a: int, c: int,
                           start_state: int, length: int) -> bytes:
    out = bytearray()
    state = start_state
    for i in range(length):
        state = (a * state + c) % m
        k = state & 0xFF
        out.append(ciphertext[i] ^ k)
    return bytes(out)


# -----------------------------------------------------------------
# 4) 文本里抽取数字（n=, e=, c= 等）
# -----------------------------------------------------------------
_INT_RE = re.compile(r"\b([0-9a-fA-FxX]+)\b")


def extract_kv_int(text: str, key: str) -> int | None:
    """从 'n = 123' 或 'n=0xff' 这样的赋值里取整数"""
    m = re.search(rf"{re.escape(key)}\s*=\s*([0-9a-fA-FxX_]+)", text)
    if not m:
        return None
    s = m.group(1).replace("_", "")
    try:
        if s.lower().startswith("0x"):
            return int(s, 16)
        return int(s)
    except ValueError:
        return None


def extract_hex_blob(text: str, key: str) -> bytes | None:
    m = re.search(rf"{re.escape(key)}\s*=\s*([0-9a-fA-F]{{8,}})", text)
    if not m:
        return None
    h = m.group(1)
    if len(h) % 2:
        h = "0" + h
    try:
        return bytes.fromhex(h)
    except ValueError:
        return None


def extract_list_int(text: str, key: str) -> list[int] | None:
    """匹配 'leak_states = [\n  1,\n  2,\n]'"""
    m = re.search(rf"{re.escape(key)}\s*=\s*\[(.*?)\]", text, re.S)
    if not m:
        return None
    body = m.group(1)
    out = []
    for part in body.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            out.append(int(part))
        except ValueError:
            return None
    return out
