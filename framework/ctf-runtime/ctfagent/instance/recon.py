"""HTTP / 端口侦察"""
from __future__ import annotations
from urllib.parse import urlparse
import socket
import re
import requests


SAFE_HEADERS = {
    "User-Agent": "Mozilla/5.0 KeeYGeeNctfAgent/recon",
}


def http_recon(url: str, timeout: int = 15) -> dict:
    info: dict = {"url": url}
    try:
        r = requests.get(url, headers=SAFE_HEADERS, timeout=timeout, allow_redirects=True)
    except requests.RequestException as e:
        info["error"] = str(e)
        return info
    info["status"] = r.status_code
    info["final_url"] = r.url
    info["headers"] = dict(r.headers)
    info["server"] = r.headers.get("Server", "")
    info["powered_by"] = r.headers.get("X-Powered-By", "")
    info["set_cookie"] = r.headers.get("Set-Cookie", "")
    body = r.text or ""
    info["title"] = ""
    m = re.search(r"<title[^>]*>(.*?)</title>", body, re.I | re.S)
    if m:
        info["title"] = m.group(1).strip()[:200]
    # 简单指纹
    fp = []
    for kw, name in [
        ("wp-content", "WordPress"), ("Joomla", "Joomla"),
        ("Django", "Django"), ("csrfmiddlewaretoken", "Django"),
        ("__VIEWSTATE", "ASP.NET"), ("X-AspNet-Version", "ASP.NET"),
        ("Flask", "Flask"), ("ThinkPHP", "ThinkPHP"),
        ("phpinfo()", "PHP debug"), ("Apache", "Apache"),
        ("nginx", "Nginx"), ("Express", "Express.js"),
        ("X-Powered-By: PHP", "PHP"),
    ]:
        hay = body + " " + str(info["headers"])
        if kw.lower() in hay.lower():
            fp.append(name)
    info["fingerprints"] = sorted(set(fp))
    info["forms"] = [str(m.group(0))[:200]
                       for m in re.finditer(r"<form[^>]*>", body, re.I)][:5]
    info["links"] = list({m.group(1)
                           for m in re.finditer(r'href=["\']([^"\']+)["\']', body)})[:30]
    return info


def port_scan_quick(host: str, ports: list[int] | None = None,
                    timeout: float = 1.0) -> list[int]:
    """轻量级 TCP connect 扫描，仅探常见端口（CTF 用）"""
    if ports is None:
        ports = [21, 22, 23, 25, 53, 80, 110, 143, 443, 445, 873, 1080,
                 1433, 1521, 2375, 2376, 3306, 3389, 5000, 5432, 5601, 5900,
                 6379, 8000, 8080, 8081, 8443, 8888, 9000, 9200, 11211, 27017]
    open_p = []
    for p in ports:
        s = socket.socket()
        s.settimeout(timeout)
        try:
            s.connect((host, p))
            open_p.append(p)
        except OSError:
            pass
        finally:
            s.close()
    return open_p


def parse_host_port(s: str) -> tuple[str, int | None]:
    if "://" in s:
        u = urlparse(s)
        return u.hostname or "", u.port
    if ":" in s:
        h, _, p = s.partition(":")
        try:
            return h, int(p)
        except ValueError:
            return h, None
    return s, None
