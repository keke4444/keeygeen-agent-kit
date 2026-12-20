"""CTF Agent 上网搜索：DuckDuckGo html 接口（免费无 key），失败回退 Bing。

解题时搜 WP/资料（如 "ctf {题目名} writeup"）。解析函数独立，离线可测。
"""
from __future__ import annotations

import html
import re
import urllib.parse
from typing import Any


def _clean(text: str) -> str:
    text = re.sub(r'<[^>]+>', ' ', text)
    text = html.unescape(text)
    return re.sub(r'\s+', ' ', text).strip()


def parse_ddg(html_text: str, limit: int = 6) -> list[dict[str, str]]:
    """解析 DuckDuckGo html 结果页。"""
    results: list[dict[str, str]] = []
    # 结果块：<a class="result__a" href="...">title</a> ... <a class="result__snippet">snippet</a>
    blocks = re.findall(
        r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>.*?'
        r'<a[^>]+class="result__snippet"[^>]*>(.*?)</a>',
        html_text, re.DOTALL)
    for href, title, snippet in blocks:
        # DDG 跳转链接取 uddg 参数
        m = re.search(r'uddg=([^&]+)', href)
        url = urllib.parse.unquote(m.group(1)) if m else href
        results.append({'title': _clean(title), 'url': url, 'snippet': _clean(snippet)[:300]})
        if len(results) >= limit:
            break
    return results


def parse_bing(html_text: str, limit: int = 6) -> list[dict[str, str]]:
    """解析 Bing 结果页（回退用）。"""
    results: list[dict[str, str]] = []
    blocks = re.findall(r'<li class="b_algo".*?<h2><a[^>]+href="([^"]+)"[^>]*>(.*?)</a></h2>(.*?)</li>',
                        html_text, re.DOTALL)
    for href, title, rest in blocks:
        snippet = _clean(rest)
        snippet = re.sub(r'^.*?</h2>', '', snippet, flags=re.DOTALL)[:300]
        results.append({'title': _clean(title), 'url': href, 'snippet': snippet})
        if len(results) >= limit:
            break
    return results


def web_search(query: str, max_results: int = 6, timeout: int = 20) -> dict[str, Any]:
    """搜索网络并返回结果列表。DuckDuckGo 优先，Bing 回退。"""
    try:
        max_results = int(max_results)
    except (TypeError, ValueError):
        max_results = 6
    max_results = max(1, min(max_results, 10))
    try:
        import requests
    except ImportError:
        return {'ok': False, 'error': 'requests_not_available'}
    headers = {'User-Agent': ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                              'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36')}
    if not isinstance(query, str) or not query.strip():
        return {'ok': False, 'error': 'empty_query', 'results': []}
    attempts = []
    q = urllib.parse.quote(query)
    for engine, url, parser in (
        ('duckduckgo', f'https://html.duckduckgo.com/html/?q={q}', parse_ddg),
        ('bing', f'https://www.bing.com/search?q={q}', parse_bing),
    ):
        try:
            resp = requests.get(url, headers=headers, timeout=timeout)
            resp.raise_for_status()
            results = parser(resp.text, limit=max_results)
            if results:
                return {'ok': True, 'engine': engine, 'query': query, 'results': results}
            attempts.append({'engine': engine, 'status': 'no_results'})
        except Exception as exc:  # noqa: BLE001 网络异常逐引擎回退
            attempts.append({'engine': engine, 'status': 'error', 'error': str(exc)})
    error = 'search_failed' if any(a['status'] == 'error' for a in attempts) else 'no_results'
    return {'ok': False, 'error': error, 'query': query, 'results': [], 'attempts': attempts}
