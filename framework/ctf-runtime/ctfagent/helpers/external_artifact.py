"""外部工件辅助Agent：处理 helper 产出的 URL"""
from __future__ import annotations
from urllib.parse import urlparse, parse_qs, unquote
import re
from .base import BaseHelper


class ExternalArtifactHelper(BaseHelper):
    def _collect_urls(self) -> list[str]:
        urls = []
        helper = self.context.get('helper') or {}
        for block in [str(self.context), str(helper), str(self.challenge), str(self.diagnosis)]:
            urls.extend(re.findall(r'https?://[^\s\'\"]+', block))
        seen = set()
        out = []
        for u in urls:
            if u not in seen:
                seen.add(u)
                out.append(u)
        return out

    def run(self) -> dict[str, object]:
        findings = []
        for u in self._collect_urls():
            findings.append({'type': 'url', 'value': u})
            try:
                pu = urlparse(u)
                findings.append({'type': 'url_host', 'value': f'{pu.scheme}://{pu.netloc}{pu.path}'})
                for k, vals in parse_qs(pu.query).items():
                    for v in vals:
                        findings.append({'type': 'query_param', 'key': k, 'value': v})
                        dv = unquote(v)
                        if dv != v:
                            findings.append({'type': 'query_param_decoded', 'key': k, 'value': dv})
            except Exception:
                pass
        return {'findings': findings}
