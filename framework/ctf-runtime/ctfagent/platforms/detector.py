"""平台识别"""
from __future__ import annotations
import requests
from .base import PlatformAdapter
from .ctfd import CTFdAdapter
from .generic import GenericHTMLAdapter


def detect_platform(sess: requests.Session, base_url: str) -> PlatformAdapter:
    base = base_url.rstrip("/")
    # CTFd: /api/v1/challenges 或 主页带 'Powered by CTFd'
    try:
        r = sess.get(base + "/api/v1/challenges", timeout=15)
        if r.status_code in (200, 403):
            ct = r.headers.get("content-type", "").lower()
            if "json" in ct:
                return CTFdAdapter(sess, base)
    except requests.RequestException:
        pass
    try:
        r = sess.get(base, timeout=15)
        if "ctfd" in r.text.lower() or "Powered by CTFd" in r.text:
            return CTFdAdapter(sess, base)
    except requests.RequestException:
        pass
    return GenericHTMLAdapter(sess, base)
