"""pcap/http 辅助Agent：从流量包里抽更多协议层文本"""
from __future__ import annotations
import re
from urllib.parse import unquote
from .base import BaseHelper


class PcapHttpHelper(BaseHelper):
    def run(self) -> dict[str, object]:
        findings = []
        for p in (self.work_dir / 'attachments').rglob('*'):
            if p.suffix.lower() not in ('.pcap', '.pcapng', '.cap'):
                continue
            try:
                data = p.read_bytes()
            except Exception:
                continue
            lines = [x.decode('utf-8', errors='replace') for x in re.findall(rb'[ -~]{6,}', data)]
            for line in lines:
                if any(k in line.lower() for k in ['http/', 'host:', 'cookie:', 'post ', 'get ', 'password', 'token', 'flag', 'ctf']):
                    findings.append({'type': 'ascii_http', 'value': line})
                if '%' in line:
                    dec = unquote(line)
                    if dec != line and any(k in dec.lower() for k in ['flag', 'ctf', 'password', 'token']):
                        findings.append({'type': 'ascii_http_urldecode', 'value': dec})
        return {'findings': findings}
