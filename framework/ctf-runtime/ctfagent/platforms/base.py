"""平台适配器基类"""
from __future__ import annotations
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urljoin
import requests


@dataclass
class FetchResult:
    challenges: list[dict[str, Any]] = field(default_factory=list)
    meta: dict[str, Any] = field(default_factory=dict)


class PlatformAdapter:
    name: str = "base"

    def __init__(self, sess: requests.Session, base_url: str):
        self.sess = sess
        self.base_url = base_url.rstrip("/")

    # ---- 子类需实现 ----
    def list_challenges(self) -> FetchResult:
        raise NotImplementedError

    def request_instance(self, challenge_id: Any) -> dict[str, Any]:
        """启动靶机：返回 {url/host/port/expires}"""
        return {}

    def submit_flag(self, challenge_id: Any, flag: str) -> dict[str, Any]:
        """提交 flag，返回 {ok, status, message}."""
        return {'ok': False, 'status': 'unsupported', 'message': 'submit not supported'}

    # ---- 通用工具 ----
    def download(self, url: str, dest: Path) -> Path | None:
        if not url:
            return None
        full = url if url.startswith("http") else urljoin(self.base_url + "/", url.lstrip("/"))
        try:
            r = self.sess.get(full, stream=True, timeout=60)
            r.raise_for_status()
        except requests.RequestException:
            return None
        dest.parent.mkdir(parents=True, exist_ok=True)
        with open(dest, "wb") as f:
            for chunk in r.iter_content(8192):
                if chunk:
                    f.write(chunk)
        return dest
