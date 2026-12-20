"""CTFd 平台适配器"""
from __future__ import annotations
from typing import Any
from urllib.parse import urljoin
from .base import PlatformAdapter, FetchResult


class CTFdAdapter(PlatformAdapter):
    name = "ctfd"

    def _api(self, path: str) -> str:
        return urljoin(self.base_url + "/", "api/v1/" + path.lstrip("/"))

    def list_challenges(self) -> FetchResult:
        res = FetchResult()
        r = self.sess.get(self._api("challenges"), timeout=30)
        r.raise_for_status()
        items = r.json().get("data", [])
        for it in items:
            cid = it["id"]
            d = self.sess.get(self._api(f"challenges/{cid}"), timeout=30)
            if d.status_code != 200:
                continue
            full = d.json().get("data", {})
            files = []
            for f in full.get("files", []):
                # CTFd 文件 URL 形如 /files/abc?token=xx
                url = f if isinstance(f, str) else f.get("url", "")
                fname = url.split("?")[0].rsplit("/", 1)[-1]
                files.append({"name": fname, "url": url, "local": ""})
            res.challenges.append({
                "id": str(cid),
                "name": full.get("name", f"chal-{cid}"),
                "raw_category": full.get("category", ""),
                "description": full.get("description", ""),
                "points": int(full.get("value") or 0),
                "files": files,
                "tags": [t.get("value", t) if isinstance(t, dict) else t
                          for t in full.get("tags", [])],
                "connection_info": full.get("connection_info", ""),
            })
        # 比赛元信息
        cfg_r = self.sess.get(self._api("configs"), timeout=15)
        if cfg_r.status_code == 200:
            res.meta = cfg_r.json().get("data", {})
        return res

    def request_instance(self, challenge_id: Any) -> dict[str, Any]:
        """尝试 CTFd 常见的 instancer 插件路径"""
        candidates = [
            ("POST", f"plugins/ctfd-whale/api/container?challenge={challenge_id}"),
            ("POST", f"containers/api/request?chal_id={challenge_id}"),
            ("POST", f"api/v1/instancer/{challenge_id}"),
        ]
        for method, path in candidates:
            url = urljoin(self.base_url + "/", path)
            try:
                r = self.sess.request(method, url, timeout=30)
                if r.status_code < 400:
                    try:
                        return r.json()
                    except ValueError:
                        return {"raw": r.text}
            except Exception:
                continue
        return {}


    def submit_flag(self, challenge_id: Any, flag: str) -> dict[str, Any]:
        payload = {'challenge_id': int(challenge_id), 'submission': flag}
        r = self.sess.post(self._api('challenges/attempt'), json=payload, timeout=30)
        try:
            data = r.json().get('data', {})
        except Exception:
            data = {'message': r.text[:500]}
        status = str(data.get('status', ''))
        message = str(data.get('message', ''))
        ok = r.status_code < 400 and status.lower() in ('correct', 'solved', 'success')
        return {'ok': ok, 'status': status or str(r.status_code), 'message': message}
