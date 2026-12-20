"""图片/二维码辅助Agent"""
from __future__ import annotations
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote
import re
from .base import BaseHelper


class ImageQrHelper(BaseHelper):
    def run(self) -> dict[str, Any]:
        out: dict[str, Any] = {'findings': []}
        try:
            import cv2  # type: ignore
        except Exception as e:
            return {'error': f'cv2 unavailable: {e}', 'findings': []}

        for p in (self.work_dir / 'attachments').rglob('*'):
            if p.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.gif'):
                continue
            img = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
            if img is None:
                continue
            det = cv2.QRCodeDetector()
            for variant, im in [('orig', img), ('inv', 255 - img)]:
                for scale in (1, 2, 3, 4, 6, 8):
                    im2 = cv2.resize(im, (im.shape[1] * scale, im.shape[0] * scale), interpolation=cv2.INTER_NEAREST) if scale != 1 else im
                    val, pts, _ = det.detectAndDecode(im2)
                    if val:
                        out['findings'].append({'type': 'qr', 'variant': variant, 'scale': scale, 'value': val})
                        try:
                            u = urlparse(val)
                            if u.scheme and u.netloc:
                                qs = parse_qs(u.query)
                                for k, vals in qs.items():
                                    for v in vals:
                                        out['findings'].append({'type': 'query_param', 'key': k, 'value': v})
                                        dv = unquote(v)
                                        if dv != v:
                                            out['findings'].append({'type': 'query_param_decoded', 'key': k, 'value': dv})
                        except Exception:
                            pass
                        return out
        return out
