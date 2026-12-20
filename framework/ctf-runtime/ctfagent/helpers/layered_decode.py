"""多层解码辅助Agent：专盯长数字串 / URL / hex / base64 套娃"""
from __future__ import annotations
from urllib.parse import urlparse, parse_qs, unquote
import base64
import re
from .base import BaseHelper


class LayeredDecodeHelper(BaseHelper):
    def _try_hex(self, s: str) -> list[dict]:
        outs = []
        hs = re.sub(r'[^0-9a-fA-F]', '', s)
        if len(hs) >= 8:
            # 偶数长度直接解
            if len(hs) % 2 == 0:
                try:
                    txt = bytes.fromhex(hs).decode('utf-8', errors='replace')
                    outs.append({'type': 'hexdecode', 'value': txt})
                except Exception:
                    pass
            # 奇数长度时补 0 再试
            if len(hs) % 2 == 1:
                try:
                    txt = bytes.fromhex('0' + hs).decode('utf-8', errors='replace')
                    outs.append({'type': 'hexdecode_pad0', 'value': txt})
                except Exception:
                    pass
            # 滑窗式：从任意偶数边界找较长 hex 串
            for m in re.finditer(r'[0-9a-fA-F]{8,}', hs):
                sub = m.group(0)
                if len(sub) % 2 == 0:
                    try:
                        txt = bytes.fromhex(sub).decode('utf-8', errors='replace')
                        outs.append({'type': 'hexdecode_sub', 'value': txt, 'source': sub[:80]})
                    except Exception:
                        pass
        return outs

    def _try_b64(self, s: str) -> list[dict]:
        outs = []
        t = s.strip()
        if len(t) >= 8:
            for candidate in (t, re.sub(r'[^A-Za-z0-9+/=_-]', '', t)):
                if len(candidate) < 8:
                    continue
                try:
                    raw = base64.b64decode(candidate + '=' * (-len(candidate) % 4), validate=False)
                    txt = raw.decode('utf-8', errors='replace')
                    outs.append({'type': 'b64decode', 'value': txt})
                except Exception:
                    pass
        return outs

    def _collect_strings(self) -> list[str]:
        vals: list[str] = []
        # challenge / diagnosis / result context
        hay = [str(self.challenge), str(self.diagnosis), str(self.context)]
        for block in hay:
            vals.extend(re.findall(r'https?://[^\s\'\"]+', block))
            vals.extend(re.findall(r'\b\d{20,}\b', block))
            vals.extend(re.findall(r'[A-Za-z0-9+/=_%-]{8,}', block))
        # steps_run output
        for s in (self.context.get('steps_run') or []):
            out = s.get('output', '') or ''
            vals.extend(re.findall(r'https?://[^\s\'\"]+', out))
            vals.extend(re.findall(r'\b\d{20,}\b', out))
            vals.extend(re.findall(r'[A-Za-z0-9+/=_%-]{8,}', out))
        # 去重保序
        seen = set()
        uniq = []
        for v in vals:
            if v not in seen:
                seen.add(v)
                uniq.append(v)
        return uniq

    def _variable_decimal_ascii(self, s: str) -> list[dict]:
        """可变长十进制 ASCII 切分：优先 2/3 位混合，寻找可打印路径。"""
        outs = []
        if not (s.isdigit() and len(s) >= 6):
            return outs

        best: list[str] = []
        seen = set()

        def score(txt: str) -> int:
            low = txt.lower()
            sc = 0
            for kw in ('flag', '%7b', '%7d', '{', '}', 'ctf', 'key'):
                if kw in low:
                    sc += 20 if kw == 'flag' else 5
            sc += sum(1 for c in txt if 32 <= ord(c) < 127)
            return sc

        def dfs(pos: int, cur: list[str]):
            if pos == len(s):
                txt = ''.join(cur)
                if txt not in seen:
                    seen.add(txt)
                    best.append(txt)
                return
            # 只尝试 2 位/3 位十进制块
            for n in (2, 3):
                if pos + n > len(s):
                    continue
                chunk = s[pos:pos+n]
                val = int(chunk)
                if 32 <= val < 127:
                    dfs(pos + n, cur + [chr(val)])
                # 允许 URL 符号与常见边界字符
                elif val in (10, 13, 37):  # LF / CR / '%'
                    ch = '%' if val == 37 else '.'
                    dfs(pos + n, cur + [ch])

        dfs(0, [])
        best = sorted(best, key=score, reverse=True)[:40]
        for txt in best:
            outs.append({'type': 'variable_decimal_ascii', 'value': txt})
            ud = unquote(txt)
            if ud != txt:
                outs.append({'type': 'variable_decimal_ascii_urldecode', 'value': ud})
                outs.extend(self._try_hex(ud))
                outs.extend(self._try_b64(ud))
            outs.extend(self._try_hex(txt))
            outs.extend(self._try_b64(txt))
        return outs

    def _numeric_group_variants(self, s: str) -> list[dict]:
        outs = []
        if not (s.isdigit() and len(s) >= 20):
            return outs

        # 先试可变长 2/3 位 ASCII 切分
        outs.extend(self._variable_decimal_ascii(s))

        for n in (2, 3, 4):
            if len(s) % n:
                continue
            chunks = [int(s[i:i+n]) for i in range(0, len(s), n)]
            # 直接按 ASCII 值解释（不可打印用 . 占位）
            txt = ''.join(chr(x) if 32 <= x < 127 else '.' for x in chunks)
            outs.append({'type': f'decimal_group_{n}', 'value': txt})
            ud = unquote(txt)
            if ud != txt:
                outs.append({'type': f'decimal_group_{n}_urldecode', 'value': ud})
                outs.extend(self._try_hex(ud))
                outs.extend(self._try_b64(ud))
            outs.extend(self._try_hex(txt))
            outs.extend(self._try_b64(txt))

            # 常见轻微变形：+1/-1、^1、^0x10、^0x20、^0x30、^0x7f
            for name, fn in [
                ('sub1', lambda x: (x - 1) & 0xff),
                ('add1', lambda x: (x + 1) & 0xff),
                ('xor1', lambda x: x ^ 0x01),
                ('xor10', lambda x: x ^ 0x10),
                ('xor20', lambda x: x ^ 0x20),
                ('xor30', lambda x: x ^ 0x30),
                ('xor7f', lambda x: x ^ 0x7f),
            ]:
                txt2 = ''.join(chr(fn(x)) if 32 <= fn(x) < 127 else '.' for x in chunks)
                if txt2 != txt and sum(c != '.' for c in txt2) >= len(txt2) * 0.5:
                    outs.append({'type': f'decimal_group_{n}_{name}', 'value': txt2})
                    ud2 = unquote(txt2)
                    if ud2 != txt2:
                        outs.append({'type': f'decimal_group_{n}_{name}_urldecode', 'value': ud2})
                        outs.extend(self._try_hex(ud2))
                        outs.extend(self._try_b64(ud2))
                    outs.extend(self._try_hex(txt2))
                    outs.extend(self._try_b64(txt2))
        return outs

    def _score(self, item: dict) -> int:
        v = str(item.get('value', ''))
        score = 0
        low = v.lower()
        for kw in ('flag{', 'ctf{', 'pwn', 'key', 'http', '%7d', '%7b', '7d', '{', '}'):
            if kw in low:
                score += 20 if kw in ('flag{', 'ctf{') else 3
        # 偏好更像规范 flag 的串
        if re.fullmatch(r'[A-Za-z0-9_]+\{[^}\r\n]{4,200}\}', v):
            score += 30
        # 偏好 flag{hex...} / flag{urlencoded...}
        m = re.search(r'\{([^}]*)\}', v)
        if m:
            inner = m.group(1)
            if re.fullmatch(r'[0-9a-fA-F.%_-]{8,}', inner):
                score += 15
        score += min(10, len(re.findall(r'[A-Za-z0-9]{6,}', v)))
        score += min(10, len(re.findall(r'[0-9a-fA-F]{6,}', v)))
        # 垃圾字符越多分越低
        score -= sum(1 for c in v if ord(c) < 32 and c not in '\t\n\r') * 2
        return score

    def run(self) -> dict[str, object]:
        findings = []
        seeds = self._collect_strings()
        for s in seeds:
            if s.startswith('http://') or s.startswith('https://'):
                findings.append({'type': 'url', 'value': s})
                pu = urlparse(s)
                for k, vals in parse_qs(pu.query).items():
                    for v in vals:
                        findings.append({'type': 'query_param', 'key': k, 'value': v})
                        dv = unquote(v)
                        if dv != v:
                            findings.append({'type': 'query_param_decoded', 'key': k, 'value': dv})
                            findings.extend(self._try_hex(dv))
                            findings.extend(self._try_b64(dv))
                        findings.extend(self._numeric_group_variants(v))
                        findings.extend(self._try_hex(v))
                        findings.extend(self._try_b64(v))
            else:
                findings.extend(self._numeric_group_variants(s))
                findings.extend(self._try_hex(s))
                findings.extend(self._try_b64(s))
        # 去重 + 排序
        seen = set()
        uniq = []
        for item in findings:
            key = (item.get('type'), item.get('key'), item.get('value'))
            if key not in seen:
                seen.add(key)
                uniq.append(item)
        uniq.sort(key=self._score, reverse=True)
        return {'findings': uniq[:120]}
