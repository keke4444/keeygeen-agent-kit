"""
attacks/crypto.py — Crypto 方向攻击模块
RSA 系列 / AES 系列 / 古典密码 / LCG / MT19937 / ECC 基础
"""

from __future__ import annotations
from pathlib import Path
from typing import Any
import base64
import logging
import math
import re

from .base import (
    BaseAttacker, AttackPlan, AttackResult,
    extract_kv_int, extract_kv_str, extract_hex_blob, extract_list_int,
)

logger = logging.getLogger("ctfagent.attacks.crypto")


# ── 数学工具 ──
def egcd(a: int, b: int) -> tuple[int, int, int]:
    if b == 0:
        return a, 1, 0
    g, x, y = egcd(b, a % b)
    return g, y, x - (a // b) * y


def modinv(a: int, m: int) -> int:
    g, x, _ = egcd(a % m, m)
    if g != 1:
        raise ValueError("逆元不存在")
    return x % m


def iroot(x: int, n: int) -> tuple[int, bool]:
    """整数 n 次方根"""
    if x < 0:
        return 0, False
    if x == 0:
        return 0, True
    lo, hi = 1, 1 << ((x.bit_length() + n - 1) // n + 2)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if mid ** n <= x:
            lo = mid
        else:
            hi = mid - 1
    return lo, lo ** n == x


def crt(rems: list[int], mods: list[int]) -> tuple[int, int]:
    """中国剩余定理"""
    M = 1
    for m in mods:
        M *= m
    x = 0
    for r, m in zip(rems, mods):
        Mi = M // m
        x = (x + r * Mi * modinv(Mi, m)) % M
    return x, M


def int_to_bytes(n: int) -> bytes:
    if n <= 0:
        return b""
    return n.to_bytes((n.bit_length() + 7) // 8, "big")


# ── RSA 攻击 ──
def rsa_wiener(n: int, e: int) -> int | None:
    """Wiener 攻击：d < n^0.25 时"""
    def cf_expansion(num, den):
        """连分数展开"""
        cf = []
        while den:
            q = num // den
            cf.append(q)
            num, den = den, num - q * den
        return cf

    def cf_convergents(cf):
        """连分数收敛"""
        h_prev, h_curr = 0, 1
        k_prev, k_curr = 1, 0
        for a in cf:
            h_next = a * h_curr + h_prev
            k_next = a * k_curr + k_prev
            h_prev, h_curr = h_curr, h_next
            k_prev, k_curr = k_curr, k_next
            yield h_curr, k_curr

    cf = cf_expansion(e, n)
    for k, d in cf_convergents(cf):
        if k == 0:
            continue
        if (e * d - 1) % k != 0:
            continue
        phi = (e * d - 1) // k
        # 解方程 x^2 - (n - phi + 1)x + n = 0
        b = n - phi + 1
        disc = b * b - 4 * n
        if disc < 0:
            continue
        s = math.isqrt(disc)
        if s * s == disc:
            return d
    return None


def rsa_fermat(n: int) -> tuple[int, int] | None:
    """费马分解：p, q 接近时"""
    a = math.isqrt(n)
    if a * a < n:
        a += 1
    for i in range(100000):
        b2 = a * a - n
        b = math.isqrt(b2)
        if b * b == b2:
            return (a - b, a + b)
        a += 1
    return None


def rsa_small_e(e: int, c: int) -> bytes | None:
    """小指数 e 开方攻击"""
    m, exact = iroot(c, e)
    if exact:
        return int_to_bytes(m)
    return None


def rsa_common_modulus(n: int, e1: int, e2: int, c1: int, c2: int) -> bytes | None:
    """共模攻击"""
    g, s1, s2 = egcd(e1, e2)
    if s1 < 0:
        c1 = modinv(c1, n)
        s1 = -s1
    if s2 < 0:
        c2 = modinv(c2, n)
        s2 = -s2
    m = (pow(c1, s1, n) * pow(c2, s2, n)) % n
    return int_to_bytes(m)


def rsa_broadcast(pairs: list[tuple[int, int]], e: int) -> bytes | None:
    """Hastad 广播攻击"""
    if len(pairs) < e:
        return None
    ns = [n for n, _ in pairs[:e]]
    cs = [c for _, c in pairs[:e]]
    m_crt, M = crt(cs, ns)
    m, exact = iroot(m_crt, e)
    if exact:
        return int_to_bytes(m)

    # CRT 分两组
    m_crt2, _ = crt(cs[:e], ns[:e])
    m2, exact2 = iroot(m_crt2, e)
    if exact2:
        return int_to_bytes(m2)
    return None


# ── AES 攻击 ──
def aes_ecb_detect(ct: bytes) -> bool:
    """ECB 模式检测：重复 16 字节块"""
    blocks = [ct[i:i+16] for i in range(0, len(ct), 16)]
    seen = set()
    dupes = 0
    for b in blocks:
        if b in seen:
            dupes += 1
        seen.add(b)
    return dupes >= 1


# ── 古典密码 ──
def vigenere_decrypt(ciphertext: str, key: str) -> str:
    result = []
    key_idx = 0
    for c in ciphertext:
        if c.isalpha():
            base = ord('A') if c.isupper() else ord('a')
            shift = ord(key[key_idx % len(key)].upper()) - ord('A')
            result.append(chr((ord(c) - base - shift) % 26 + base))
            key_idx += 1
        else:
            result.append(c)
    return ''.join(result)


def rot_all(text: str) -> list[tuple[int, str]]:
    results = []
    for k in range(1, 26):
        t = []
        for c in text:
            if c.isalpha():
                base = ord('a') if c.islower() else ord('A')
                t.append(chr((ord(c) - base + k) % 26 + base))
            else:
                t.append(c)
        results.append((k, ''.join(t)))
    return results


# ── LCG ──
def lcg_recover(states: list[int], m: int) -> tuple[int, int] | None:
    """从连续状态恢复 LCG 参数 a, c"""
    if len(states) < 3:
        return None
    s0, s1, s2 = states[0], states[1], states[2]
    a = ((s2 - s1) * modinv((s1 - s0) % m, m)) % m
    c = (s1 - a * s0) % m
    # 验证
    if (a * s1 + c) % m == s2:
        return a, c
    return None


def lcg_keystream_decrypt(ct: bytes, m: int, a: int, c: int,
                          start_state: int, length: int) -> bytes:
    pt = []
    state = start_state
    for i in range(length):
        state = (a * state + c) % m
        key_byte = state & 0xff
        pt.append(ct[i] ^ key_byte)
    return bytes(pt)


# ── MT19937 ──
def mt19937_untemper(y: int) -> int:
    """逆转 MT19937 temper 操作"""
    y ^= y >> 18
    y ^= (y << 15) & 0xefc60000
    # 逆转 y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 14) & 0x94284000  # 额外的移位
    tmp = y
    tmp = y ^ ((y << 7) & 0x9d2c5680)
    tmp = y ^ ((tmp << 7) & 0x9d2c5680)
    tmp = y ^ ((tmp << 7) & 0x9d2c5680)
    y = tmp
    # 逆转 y ^= y >> 11
    y ^= y >> 11
    y ^= y >> 22
    return y


# ── 编码检测 ──
def detect_encoding(text: str) -> list[dict]:
    results = []
    t = text.strip()

    # hex
    hs = re.sub(r'[^0-9a-fA-F]', '', t)
    if 4 <= len(hs) <= 10000 and len(hs) % 2 == 0:
        try:
            decoded = bytes.fromhex(hs)
            if all(32 <= b < 127 or b in (9, 10, 13) for b in decoded[:100]):
                results.append({"type": "hex", "value": decoded[:200].decode("utf-8", errors="replace")})
        except Exception:
            pass

    # base64
    compact = re.sub(r'[^A-Za-z0-9+/=_-]', '', t)
    if len(compact) >= 8:
        for pad in (0, 1, 2, 3):
            try:
                raw = base64.b64decode(compact + "=" * ((-len(compact)) % 4))
                if all(32 <= b < 127 or b in (9, 10, 13) for b in raw[:100]):
                    results.append({"type": "base64", "value": raw[:500].decode("utf-8", errors="replace")})
                    break
            except Exception:
                pass

    # base32
    try:
        raw = base64.b32decode(t.upper())
        results.append({"type": "base32", "value": raw[:200].decode("utf-8", errors="replace")})
    except Exception:
        pass

    # base58 (bitcoin)
    b58alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    if all(c in b58alphabet for c in t.strip()):
        try:
            n = 0
            for c in t.strip():
                n = n * 58 + b58alphabet.index(c)
            results.append({"type": "base58", "value": int_to_bytes(n)[:200].decode("utf-8", errors="replace")})
        except Exception:
            pass

    return results


class CryptoAttacker(BaseAttacker):
    category = "Crypto"

    def analyze(self, challenge, recon=None, rag_hits=None):
        plans = []
        desc = (challenge.get("description") or "").lower()
        tags = " ".join(challenge.get("tags", [])).lower()

        # 1. 编码探测
        plans.append(AttackPlan(
            name="encoding_check",
            description="编码探测：hex/base64/base32/base58/ROT",
            priority=1,
        ))

        text = desc + "\n"
        for f in self.attachments():
            try:
                text += f.read_text(encoding="utf-8", errors="replace")
            except Exception:
                pass

        # 2. RSA 攻击系列
        n = extract_kv_int(text, "n") or extract_kv_int(text, "N")
        e = extract_kv_int(text, "e") or extract_kv_int(text, "E")
        c = extract_kv_int(text, "c") or extract_kv_int(text, "C") or extract_kv_int(text, "ct") or extract_kv_int(text, "ciphertext")

        if n and e:
            if e == 3 or e == 5:
                plans.append(AttackPlan(
                    name="rsa_small_e",
                    description=f"RSA 小指数攻击 (e={e})",
                    priority=2,
                ))
            # Wiener
            if n.bit_length() >= 512:
                plans.append(AttackPlan(
                    name="rsa_wiener",
                    description="RSA Wiener 攻击 (小 d)",
                    priority=5,
                ))
            # 费马
            plans.append(AttackPlan(
                name="rsa_fermat",
                description="RSA 费马分解 (接近 p,q)",
                priority=6,
            ))
            # 广播
            if e and e <= 7:
                ns = []
                for i in range(1, 8):
                    v = extract_kv_int(text, f"n{i}")
                    if v:
                        ns.append(v)
                if len(ns) >= e:
                    plans.append(AttackPlan(
                        name="rsa_broadcast",
                        description=f"RSA Håstad 广播攻击 (e={e}, n≥{e})",
                        priority=3,
                    ))

        # 共模（同 n 不同 e）：不要求存在单一 e，e1/e2 即可触发
        e1 = extract_kv_int(text, "e1") or extract_kv_int(text, "e")
        e2 = extract_kv_int(text, "e2")
        if n and e1 and e2 and e1 != e2:
            plans.append(AttackPlan(
                name="rsa_common_modulus",
                description="RSA 共模攻击",
                priority=2,
            ))

        # 3. LCG
        if "lcg" in desc or "linear congruential" in desc or "leak" in text:
            m_val = extract_kv_int(text, "m") or extract_kv_int(text, "mod")
            states = extract_list_int(text, "leak_states") or extract_list_int(text, "states")
            ct = extract_hex_blob(text, "ciphertext") or extract_hex_blob(text, "ct")
            if m_val and states and len(states) >= 3:
                plans.append(AttackPlan(
                    name="lcg_recover",
                    description="LCG 参数恢复 + 流解密",
                    priority=3,
                ))

        # 4. 古典密码
        if any(kw in desc for kw in ["caesar", "vigenere", "rot", "置换", "凯撒", "维吉尼亚"]):
            plans.append(AttackPlan(
                name="classical",
                description="古典密码分析",
                priority=4,
            ))

        # 5. MT19937
        if "mt19937" in desc or "mersenne" in desc or "mt" in text:
            plans.append(AttackPlan(
                name="mt19937",
                description="MT19937 状态恢复/预测",
                priority=5,
            ))

        # 6. AES
        if "aes" in desc or "ecb" in desc or "cbc" in desc or "gcm" in desc:
            plans.append(AttackPlan(
                name="aes_attack",
                description="AES 攻击检测",
                priority=4,
            ))

        # 7. LLM 辅助分析
        plans.append(AttackPlan(
            name="llm_analysis",
            description="LLM 辅助密码分析",
            priority=8,
        ))

        return sorted(plans, key=lambda p: p.priority)

    def execute(self, plan: AttackPlan) -> AttackResult:
        res = AttackResult(plan_name=plan.name)
        handler = getattr(self, f"_exec_{plan.name}", None)
        if handler:
            try:
                handler(res, plan.args)
            except Exception as e:
                res.error = str(e)
        return res

    def _collect_text(self) -> str:
        # 描述里的 n/e/c 是最常见的参数来源，必须先并入，否则只读附件会漏参
        ch = getattr(self, "challenge", None) or {}
        text = (str(ch.get("description") or "") + "\n") if ch.get("description") else ""
        for f in self.attachments():
            try:
                text += f.read_text(encoding="utf-8", errors="replace") + "\n"
            except Exception:
                try:
                    text += f.read_bytes().hex() + "\n"
                except Exception:
                    pass
        return text

    def _exec_encoding_check(self, res: AttackResult, args: dict):
        res.output = "=== 编码探测 ===\n"
        text = self._collect_text()

        # 逐行/逐词检查
        for line in text.splitlines():
            line = line.strip()
            if not line or len(line) < 4:
                continue
            results = detect_encoding(line)
            for r in results:
                res.output += f"{r['type']}: {r['value'][:200]}\n"
                res.extract_flag(r["value"])

        # ROT 全部尝试
        for k, d in rot_all(text[:2000]):
            if "flag" in d.lower() or "ctf" in d.lower():
                res.output += f"ROT{k}: {d[:200]}\n"
                res.extract_flag(d)

    def _exec_rsa_small_e(self, res: AttackResult, args: dict):
        text = self._collect_text()
        n = extract_kv_int(text, "n") or extract_kv_int(text, "N")
        e = extract_kv_int(text, "e") or extract_kv_int(text, "E")
        c = extract_kv_int(text, "c") or extract_kv_int(text, "C") or extract_kv_int(text, "ciphertext")
        if n and e and c:
            m = rsa_small_e(e, c)
            if m:
                res.output += f"⚡ RSA 小指数攻击成功！\n"
                try:
                    flag = m.decode("utf-8", errors="replace")
                    res.output += f"消息: {flag}\n"
                    res.extract_flag(flag)
                except Exception:
                    res.output += f"消息 (raw): {m.hex()}\n"
            else:
                res.output += "小指数攻击未命中\n"

    def _exec_rsa_wiener(self, res: AttackResult, args: dict):
        text = self._collect_text()
        n = extract_kv_int(text, "n") or extract_kv_int(text, "N")
        e = extract_kv_int(text, "e") or extract_kv_int(text, "E")
        c = extract_kv_int(text, "c") or extract_kv_int(text, "C") or extract_kv_int(text, "ciphertext")
        if n and e:
            res.output += f"RSA: n={n.bit_length()}bits, e={e.bit_length()}bits\n"
            d = rsa_wiener(n, e)
            if d:
                res.output += f"⚡ Wiener 攻击成功！d={d}\n"
                if c:
                    m = pow(c, d, n)
                    flag = int_to_bytes(m)
                    try:
                        flag_str = flag.decode("utf-8", errors="replace")
                        res.output += f"消息: {flag_str}\n"
                        res.extract_flag(flag_str)
                    except Exception:
                        res.output += f"消息 (hex): {flag.hex()}\n"
            else:
                res.output += "Wiener 攻击失败（d 可能不够小）\n"

    def _exec_rsa_fermat(self, res: AttackResult, args: dict):
        text = self._collect_text()
        n = extract_kv_int(text, "n") or extract_kv_int(text, "N")
        e_val = extract_kv_int(text, "e") or extract_kv_int(text, "E")
        c = extract_kv_int(text, "c") or extract_kv_int(text, "C") or extract_kv_int(text, "ciphertext")
        if n:
            res.output += f"尝试费马分解 n (bits={n.bit_length()})...\n"
            factors = rsa_fermat(n)
            if factors:
                p, q = factors
                res.output += f"⚡ 费马分解成功！\n"
                res.output += f"p = {p}\nq = {q}\n"
                if e_val and c:
                    phi = (p - 1) * (q - 1)
                    d = modinv(e_val, phi)
                    m = pow(c, d, n)
                    flag = int_to_bytes(m)
                    try:
                        flag_str = flag.decode("utf-8", errors="replace")
                        res.output += f"消息: {flag_str}\n"
                        res.extract_flag(flag_str)
                    except Exception:
                        res.output += f"消息 (hex): {flag.hex()}\n"
            else:
                res.output += "费马分解失败（p, q 可能不相近）\n"

    def _exec_rsa_common_modulus(self, res: AttackResult, args: dict):
        text = self._collect_text()
        n = extract_kv_int(text, "n") or extract_kv_int(text, "N")
        e1 = extract_kv_int(text, "e1") or extract_kv_int(text, "e")
        e2 = extract_kv_int(text, "e2")
        c1 = extract_kv_int(text, "c1") or extract_kv_int(text, "c")
        c2 = extract_kv_int(text, "c2")
        if n and e1 and e2 and c1 and c2:
            res.output += f"尝试共模攻击: e1={e1}, e2={e2}\n"
            msg = rsa_common_modulus(n, e1, e2, c1, c2)
            if msg:
                flag = msg.decode("utf-8", errors="replace")
                res.output += f"⚡ 共模攻击成功！\n{flag}\n"
                res.extract_flag(flag)
            else:
                res.output += "共模攻击失败 (gcd(e1,e2) != 1)\n"

    def _exec_rsa_broadcast(self, res: AttackResult, args: dict):
        text = self._collect_text()
        e = extract_kv_int(text, "e") or extract_kv_int(text, "E")
        if not e:
            e = 3  # 默认尝试
        pairs = []
        for i in range(1, 8):
            n = extract_kv_int(text, f"n{i}")
            c = extract_kv_int(text, f"c{i}")
            if n and c:
                pairs.append((n, c))
        if len(pairs) >= 2:
            res.output += f"尝试 Håstad 广播攻击: e={e}, 组数={len(pairs)}\n"
            msg = rsa_broadcast(pairs, e)
            if msg:
                flag = msg.decode("utf-8", errors="replace")
                res.output += f"⚡ 广播攻击成功！\n{flag}\n"
                res.extract_flag(flag)
            else:
                res.output += "广播攻击失败\n"

    def _exec_lcg_recover(self, res: AttackResult, args: dict):
        text = self._collect_text()
        m = extract_kv_int(text, "m") or extract_kv_int(text, "mod")
        states = extract_list_int(text, "leak_states") or extract_list_int(text, "states")
        ct = extract_hex_blob(text, "ciphertext") or extract_hex_blob(text, "ct")
        if m and states and len(states) >= 3:
            rec = lcg_recover(states, m)
            if rec:
                a, c = rec
                res.output += f"⚡ LCG 参数恢复成功！\n"
                res.output += f"a = {a}\nc = {c}\n"
                if ct:
                    pt = lcg_keystream_decrypt(ct, m, a, c, states[-1], len(ct))
                    flag = pt.decode("utf-8", errors="replace")
                    res.output += f"解密: {flag}\n"
                    res.extract_flag(flag)
            else:
                res.output += "LCG 恢复失败\n"

    def _exec_classical(self, res: AttackResult, args: dict):
        text = self._collect_text()[:2000]
        for k, d in rot_all(text):
            if "flag" in d.lower() or "ctf" in d.lower():
                res.output += f"ROT{k}: {d[:300]}\n"
                res.extract_flag(d)

    def _exec_mt19937(self, res: AttackResult, args: dict):
        res.output = "=== MT19937 分析 ===\n"
        res.output += """
MT19937 逆向/预测:

已知 624 个连续 32 位输出 → 可以恢复完整状态 → 预测后续

from randcrack import RandCrack
rc = RandCrack()
for v in known_outputs[:624]:
    rc.predict(v)
print(rc.predict_randrange(0, 2**32))

如果输出少于 624 个:
- 可以通过 z3 约束求解
- 或者利用部分输出 + 已知前缀/后缀约束
"""
        text = self._collect_text()
        # 尝试提取可能的状态值
        nums = re.findall(r'\b(\d{6,11})\b', text)
        ints = [int(n) for n in nums if int(n) < 2**32]
        if len(ints) >= 10:
            res.output += f"提取到 {len(ints)} 个可能的状态值\n"
            res.output += f"前 10 个: {ints[:10]}\n"

    def _exec_aes_attack(self, res: AttackResult, args: dict):
        res.output = "=== AES 攻击检测 ===\n"
        text = self._collect_text()
        ct = extract_hex_blob(text, "ciphertext") or extract_hex_blob(text, "ct") or extract_hex_blob(text, "encrypted")

        if ct:
            res.output += f"密文长度: {len(ct)} bytes ({len(ct)//16} 块)\n"
            if aes_ecb_detect(ct):
                res.output += "⚠️ ECB 模式检测: 有重复 16 字节块！\n"
                res.output += "  可利用 ECB byte-at-a-time 攻击\n"
            else:
                res.output += "✅ 无重复块，非 ECB 或已加盐\n"

        res.output += """
AES 攻击指南:
  ECB byte-at-a-time:
    构造可控输入前缀，逐字节爆破

  CBC padding oracle:
    利用 padding 错误信息逐步解密

  GCM nonce重用:
    两条相同 nonce 的密文 → keystream 泄露
    keystream = ct1 XOR pt1
    pt2 = ct2 XOR keystream
"""

    def _exec_llm_analysis(self, res: AttackResult, args: dict):
        """交给 LLM 分析"""
        if self.llm and self.llm.available():
            text = self._collect_text()[:4000]
            ctx = f"这是 CTF 密码学题目。分析给出的数据和可能的解法：\n\n{text}"
            try:
                rep = self.llm.chat(ctx)
                res.output = f"LLM 分析:\n{rep.text[:2000]}"
            except Exception as e:
                res.output = f"LLM 分析错误: {e}"
        else:
            res.output = "LLM 不可用，跳过"
