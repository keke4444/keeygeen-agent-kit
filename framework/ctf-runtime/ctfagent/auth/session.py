"""HTTP 会话与 Cookie 管理"""
from __future__ import annotations
from http.cookiejar import MozillaCookieJar
from pathlib import Path
from typing import Iterable
import json
import requests


def parse_cookie_header(s: str) -> dict[str, str]:
    """'a=1; b=2' -> {'a':'1','b':'2'}"""
    out: dict[str, str] = {}
    for piece in s.split(";"):
        piece = piece.strip()
        if not piece or "=" not in piece:
            continue
        k, _, v = piece.partition("=")
        out[k.strip()] = v.strip()
    return out


def load_cookies_from_json(path: Path) -> dict[str, str]:
    """支持浏览器扩展导出的 [{name,value,domain,...}] 或 dict"""
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict):
        return {str(k): str(v) for k, v in data.items()}
    out = {}
    for item in data:
        if "name" in item and "value" in item:
            out[item["name"]] = item["value"]
    return out


def build_session(
    *,
    user_agent: str = "Mozilla/5.0",
    proxy: str = "",
    cookies: dict[str, str] | None = None,
    cookie_file: Path | None = None,
    cookie_header: str | None = None,
    timeout: int = 30,
) -> requests.Session:
    sess = requests.Session()
    sess.headers.update({
        "User-Agent": user_agent,
        "Accept": "text/html,application/json,*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    })
    if proxy:
        sess.proxies = {"http": proxy, "https": proxy}

    merged: dict[str, str] = {}
    if cookies:
        merged.update(cookies)
    if cookie_file:
        p = Path(cookie_file)
        if p.suffix.lower() == ".json":
            merged.update(load_cookies_from_json(p))
        else:
            jar = MozillaCookieJar(str(p))
            jar.load(ignore_discard=True, ignore_expires=True)
            for c in jar:
                merged[c.name] = c.value
    if cookie_header:
        merged.update(parse_cookie_header(cookie_header))
    for k, v in merged.items():
        sess.cookies.set(k, v)

    sess.request_timeout = timeout  # type: ignore
    return sess


def authed(sess: requests.Session, url: str) -> bool:
    """简单检查会话是否有效（有 cookie 且能 GET 200）"""
    try:
        r = sess.get(url, timeout=15, allow_redirects=True)
        return r.status_code < 400 and "login" not in r.url.lower()
    except requests.RequestException:
        return False
