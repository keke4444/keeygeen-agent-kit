"""递归解码辅助Agent：继续吃其他 helper 的产出"""
from __future__ import annotations
from urllib.parse import unquote, urlparse, parse_qs
import base64
import re
from .base import BaseHelper


class RecursiveDecodeHelper(BaseHelper):
    def _variants(self, s: str) -> list[dict]:
        outs = []
        s = s.strip()
        if not s:
            return outs
        outs.append({'type': 'seed', 'value': s})

        # URL decode
        try:
            u = unquote(s)
            if u != s:
                outs.append({'type': 'urldecode', 'value': u})
        except Exception:
            pass

        # base64
        compact = re.sub(r'[^A-Za-z0-9+/=_-]', '', s)
        if len(compact) >= 8:
            try:
                raw = base64.b64decode(compact + '=' * (-len(compact) % 4), validate=False)
                txt = raw.decode('utf-8', errors='replace')
                outs.append({'type': 'b64decode', 'value': txt})
            except Exception:
                pass

        # hex
        hs = re.sub(r'[^0-9a-fA-F]', '', s)
        if len(hs) >= 8:
            for candidate in (hs, ('0' + hs) if len(hs) % 2 else ''):
                if candidate and len(candidate) % 2 == 0:
                    try:
                        txt = bytes.fromhex(candidate).decode('utf-8', errors='replace')
                        outs.append({'type': 'hexdecode', 'value': txt})
                    except Exception:
                        pass

        # URL query params
        if s.startswith('http://') or s.startswith('https://'):
            try:
                pu = urlparse(s)
                for k, vals in parse_qs(pu.query).items():
                    for v in vals:
                        outs.append({'type': 'query_param', 'key': k, 'value': v})
            except Exception:
                pass

        return outs

    def _collect_seeds(self) -> list[str]:
        seeds = []
        helper = self.context.get('helper') or {}
        result = helper.get('result') or {}
        findings = result.get('findings') or []
        for item in findings:
            v = item.get('value')
            if isinstance(v, str) and len(v) >= 4:
                seeds.append(v)
        return seeds

    def run(self) -> dict[str, object]:
        findings = []
        seen = set()
        queue = self._collect_seeds()
        depth = 0
        while queue and depth < 3:
            new_queue = []
            for s in queue:
                if s in seen:
                    continue
                seen.add(s)
                for item in self._variants(s):
                    findings.append(item)
                    v = item.get('value')
                    if isinstance(v, str) and v not in seen and len(v) >= 4:
                        new_queue.append(v)
            queue = new_queue
            depth += 1
        return {'findings': findings[:200], 'depth': depth}
