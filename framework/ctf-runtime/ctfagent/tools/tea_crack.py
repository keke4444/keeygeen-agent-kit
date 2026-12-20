"""TEA 族块加密的确定性自动破解（2048_master 解法自动化）。

不依赖 IDA/LLM。对「输入经 TEA/XTEA 变体加密后与数据段密文比较」的校验型逆向题：
1. 扫描 delta 特征常数（0x9E3779B9 TEA / 0x3E9779B9 本变体 / 0x61C88647 XTEA）；
2. 提取 16 字节候选密钥（可打印串）与候选密文块（0 填充边界前的高熵 run）；
3. 枚举变体参数（轮数公式/最后元素步骤）解密；
4. 用 flag 前缀 + 结尾 + 全可打印 + 长度约束锁定唯一答案。

核心解密器与 `_decrypt_2048_xtra.py` 一致（encrypt∘decrypt 往返已验证）。
"""
from __future__ import annotations

from typing import Any
import re

MASK = 0xFFFFFFFF
# delta 特征：值 -> 小端字节模式
DELTA_PATTERNS = {
    0x9E3779B9: bytes.fromhex("b979379e"),   # TEA/XXTEA delta
    0x3E9779B9: bytes.fromhex("b979973e"),   # 2048 变体 delta
    0x61C88647: bytes.fromhex("4786c861"),   # XTEA delta
    0xC6EF3720: bytes.fromhex("2037efc6"),   # XTEA delta>>1
}

_KEY_RE = re.compile(rb'[A-Za-z0-9_@!%^&*#]{16,16}')
# 库符号前缀（libstdc++/libc 的 16 字符符号名不是 key，过滤掉避免挤占名额）
_LIB_SYMBOL_PREFIXES = (b'_M_', b'__', b'_Z', b'_S_', b'_GLOBAL_', b'_ZSt', b'_ZN')
# Itanium ABI mangled 前缀：N<数字>__（如 N10__cxxabiv115_），含数字但绝非法则 key
_MANGLED_RE = re.compile(rb'^N\d{1,3}__')


def find_delta_offsets(data: bytes) -> list[tuple[int, int]]:
    """扫描 delta 常数字节序列，返回 [(文件偏移, delta 值)]。"""
    hits: list[tuple[int, int]] = []
    for delta, pattern in DELTA_PATTERNS.items():
        start = 0
        while True:
            i = data.find(pattern, start)
            if i < 0:
                break
            hits.append((i, delta))
            start = i + 1
    return hits


def candidate_keys(data: bytes, max_keys: int = 80) -> list[bytes]:
    """16 字节可打印候选密钥。过滤库符号名；imm64 拼接候选绝对优先。

    关键：key 可能不是字符串常量而是代码里的两个 imm64 立即数
    （编译器把 strcpy 优化成 `48 b8 <8字节>` mov rax,imm64，如
    '2048mast' + mov + 'er2048ma'），因此除直接 16 字节 run 外，
    还按 x86-64 imm64 指令结构提取相邻立即数段拼接。
    """
    keys: list[bytes] = []
    seen: set[bytes] = set()
    imm64_cands: set[bytes] = set()

    def _is_lib(k: bytes) -> bool:
        return k.startswith(_LIB_SYMBOL_PREFIXES) or bool(_MANGLED_RE.match(k))

    def add(k: bytes, from_imm64: bool = False) -> None:
        if k in seen or _is_lib(k):
            return
        seen.add(k)
        if from_imm64:
            imm64_cands.add(k)
        keys.append(k)

    for m in _KEY_RE.finditer(data):
        add(m.group(0))
    # imm64 段：`48 b8 <8 字节>`，要求 ≥6 个字母数字
    _ALNUM = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_@!%^&*#"
    segs: list[tuple[int, bytes]] = []
    for m in re.finditer(rb'\x48\xb8(.{8})', data, re.DOTALL):
        imm = m.group(1)
        if sum(c in _ALNUM for c in imm) >= 6:
            segs.append((m.start(), imm))
    for i in range(len(segs) - 1):
        s1, k1 = segs[i]
        s2, k2 = segs[i + 1]
        if 0 <= s2 - (s1 + 10) <= 8:
            cand = (k1 + k2)[:16]
            if len(cand) == 16:
                add(cand, from_imm64=True)
    # 排序：imm64 拼接（最强特征）> 含数字 > 其他
    keys.sort(key=lambda k: (k not in imm64_cands,
                             not any(c in b"0123456789" for c in k)))
    return keys[:max_keys]


def candidate_cipher_blocks(data: bytes, min_len: int = 16, max_len: int = 64,
                            max_blocks: int = 30) -> list[bytes]:
    """0 填充边界前的高熵字节 run（密文块特征：40 字节高熵 + 00 填充）。

    返回按熵/长度排序的块（长度取 4 的倍数截断）。
    """
    blocks: list[bytes] = []
    i = 0
    n = len(data)
    while i < n:
        if data[i] == 0:
            i += 1
            continue
        j = i
        while j < n and data[j] != 0:
            j += 1
        run = data[i:j]
        # 后跟 ≥4 个 0 且 run 长 16-64：密文块特征
        tail_zero = j < n - 4 and data[j:j + 4] == b"\x00" * 4
        if tail_zero and min_len <= len(run) <= max_len:
            length = (len(run) // 4) * 4
            if length >= min_len:
                block = run[:length]
                if block not in blocks:
                    blocks.append(block)
        i = j + 1
    # 熵优先排序（高熵更像密文），再按长度
    def _entropy(b: bytes) -> float:
        freq = [0] * 256
        for x in b:
            freq[x] += 1
        import math
        ln = len(b)
        return -sum((c / ln) * math.log2(c / ln) for c in freq if c)

    blocks.sort(key=lambda b: (-_entropy(b), -len(b)))
    return blocks[:max_blocks]


def _words(data: bytes) -> list[int]:
    return [int.from_bytes(data[i:i + 4], "little") for i in range(0, len(data), 4)]


def _pack(words: list[int]) -> bytes:
    return b"".join(w.to_bytes(4, "little") for w in words)


def encrypt_variant(block: list[int], key_words: list[int], delta: int,
                    a_num: int, b_num: int, last_step: bool) -> list[int]:
    """2048 变体加密：主循环 i=0..n-2 + 可选最后元素步骤。"""
    n = len(block)
    rounds = a_num // n + b_num
    sum_ = 0
    prev = block[n - 1]
    while True:
        sum_ = (sum_ + delta) & MASK
        idx = (sum_ >> 2) & 3
        for i in range(n - 1):
            nxt = block[i + 1]
            cur = block[i]
            t = (((nxt << 2) ^ (prev >> 5)) + ((nxt >> 3) ^ (prev << 4))) & MASK
            k = (key_words[(i & 3) ^ idx] ^ prev) & MASK
            f = (((sum_ ^ nxt) + k) & MASK) ^ t
            block[i] = (cur + f) & MASK
            prev = block[i]
        if last_step:
            fc = block[0]
            cur = block[n - 1]
            prev2 = block[n - 2]
            t = (((fc << 2) ^ (prev2 >> 5)) + ((fc >> 3) ^ (prev2 << 4))) & MASK
            k = (key_words[((n - 1) & 3) ^ idx] ^ prev2) & MASK
            f = (((sum_ ^ fc) + k) & MASK) ^ t
            block[n - 1] = (cur + f) & MASK
            prev = block[n - 1]
        rounds -= 1
        if rounds == 0:
            break
    return block


def decrypt_variant(block: list[int], key_words: list[int], delta: int,
                    a_num: int, b_num: int, last_step: bool) -> list[int]:
    n = len(block)
    rounds = a_num // n + b_num
    sums = [((i + 1) * delta) & MASK for i in range(rounds)]
    for r in range(rounds - 1, -1, -1):
        sum_ = sums[r]
        idx = (sum_ >> 2) & 3
        if last_step:
            fc = block[0]
            prev2 = block[n - 2]
            cur = block[n - 1]
            t = (((fc << 2) ^ (prev2 >> 5)) + ((fc >> 3) ^ (prev2 << 4))) & MASK
            k = (key_words[((n - 1) & 3) ^ idx] ^ prev2) & MASK
            f = (((sum_ ^ fc) + k) & MASK) ^ t
            block[n - 1] = (cur - f) & MASK
        for i in range(n - 2, -1, -1):
            nxt = block[i + 1]
            prev = block[i - 1] if i > 0 else block[n - 1]
            cur = block[i]
            t = (((nxt << 2) ^ (prev >> 5)) + ((nxt >> 3) ^ (prev << 4))) & MASK
            k = (key_words[(i & 3) ^ idx] ^ prev) & MASK
            f = (((sum_ ^ nxt) + k) & MASK) ^ t
            block[i] = (cur - f) & MASK
    return block


# 变体参数枚举：轮数公式 rounds = A//n + B，最后元素步骤开/关
_VARIANT_PARAMS = [
    (0x34, 6, True),    # 2048 变体（52//n+6，含最后元素步骤）
    (0x34, 6, False),
    (52, 0, True),      # XXTEA 风格轮数（无额外 B）
    (52, 0, False),
    (52, 6, True),
    (52, 6, False),
]


def _flag_candidate(plain: bytes, prefixes: list[str]) -> str | None:
    """解密块 -> flag 候选：截 0 填充、全可打印、前缀匹配、} 结尾、长度 16-48。"""
    text = plain.rstrip(b"\x00")
    if not (16 <= len(text) <= 48):
        return None
    if any(not (0x20 <= b <= 0x7E) for b in text):
        return None
    s = text.decode("ascii", errors="strict")
    if not s.endswith("}"):
        return None
    for p in prefixes:
        if s.startswith(p):
            return s
    # 无前缀命中但含 { 且以 } 结尾：也保留（前缀库可能不齐）
    if "{" in s:
        return s
    return None


def tea_family_crack(path: str, prefixes: list[str] | None = None,
                     extra_keys: list[bytes] | None = None) -> dict[str, Any]:
    """自动破解 TEA 族加密校验题。返回 {ok, flag, candidates, notes}。"""
    from pathlib import Path
    try:
        data = Path(path).read_bytes()
    except OSError as exc:
        return {'ok': False, 'error': f'read_failed:{exc}', 'flag': '', 'candidates': [], 'notes': []}

    prefixes = [p for p in (prefixes or []) if p]
    notes: list[str] = []

    delta_hits = find_delta_offsets(data)
    if not delta_hits:
        return {'ok': False, 'error': 'no_tea_delta_signature', 'flag': '',
                'candidates': [], 'notes': ['未发现 TEA 族 delta 特征常数']}
    notes.append(f'delta 特征命中 {len(delta_hits)} 处: '
                 f'{[hex(d) for _, d in delta_hits[:8]]}')

    keys = candidate_keys(data) + list(extra_keys or [])
    keys = list(dict.fromkeys(keys))
    if not keys:
        return {'ok': False, 'error': 'no_key_candidate', 'flag': '',
                'candidates': [], 'notes': notes + ['无 16 字节候选密钥']}
    notes.append(f'候选密钥 {len(keys)} 个: {[k.decode()[:16] for k in keys[:6]]}')

    blocks = candidate_cipher_blocks(data)
    if not blocks:
        return {'ok': False, 'error': 'no_cipher_block_candidate', 'flag': '',
                'candidates': [], 'notes': notes + ['无密文块候选']}
    notes.append(f'候选密文块 {len(blocks)} 个（长度: {[len(b) for b in blocks[:6]]}）')

    candidates: list[str] = []
    seen_flags: set[str] = set()
    for delta in {d for _, d in delta_hits}:
        for key in keys:
            key_words = [int.from_bytes(key[i:i + 4], "little")
                         for i in range(0, len(key), 4)]
            for block in blocks:
                words = _words(block)
                for a_num, b_num, last_step in _VARIANT_PARAMS:
                    plain = _pack(decrypt_variant(list(words), key_words,
                                                  delta, a_num, b_num, last_step))
                    cand = _flag_candidate(plain, prefixes)
                    if cand and cand not in seen_flags:
                        seen_flags.add(cand)
                        candidates.append(cand)
    candidates.sort(key=lambda c: (c.startswith(tuple(prefixes)) if prefixes else True, len(c)),
                    reverse=True)
    if candidates:
        return {'ok': True, 'flag': candidates[0], 'candidates': candidates[:10], 'notes': notes}
    return {'ok': False, 'error': 'no_flag_candidate', 'flag': '',
            'candidates': [], 'notes': notes}
