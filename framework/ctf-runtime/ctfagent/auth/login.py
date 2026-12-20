"""自动登录辅助（可选；如已有 cookie 则跳过）"""
from __future__ import annotations
import re
import requests
from urllib.parse import urljoin


def ctfd_login(sess: requests.Session, base_url: str, username: str, password: str) -> bool:
    """CTFd 登录：拿 nonce -> POST /login"""
    url = urljoin(base_url.rstrip("/") + "/", "login")
    r = sess.get(url, timeout=20)
    m = re.search(r'name=["\']nonce["\']\s+value=["\']([^"\']+)["\']', r.text)
    if not m:
        return False
    nonce = m.group(1)
    r = sess.post(url, data={"name": username, "password": password, "nonce": nonce},
                  allow_redirects=True, timeout=20)
    return r.status_code < 400 and "login" not in r.url.lower()
