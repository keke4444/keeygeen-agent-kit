"""HTML 高亮源码清洗：把 PHP highlight_file() 等语法高亮 HTML 还原成纯文本源码。

背景（[HCTF 2018]WarmUp 实测）：source.php 用 highlight_file(__FILE__) 返回
`<span style="color: #0000BB">&lt;?php<br />...&nbsp;` 形式的高亮 HTML。Agent
读不出干净的 PHP 逻辑，以为没拿到源码，于是反复 GET 同一个 source.php（一次会话
里 7+ 次，多数还 cached=true），白白浪费步数。本模块把这类 HTML 还原成可读源码，
Agent 一次就能读懂 checkFile 白名单/绕过逻辑。
"""
from __future__ import annotations

import html as _html
import re


# PHP highlight_file 的高亮 HTML 特征：大量 <span style="color:#..."> 包裹
_HIGHLIGHT_MARKERS = (
    '<span style="color:',
    'highlight_file',
    '&lt;?php',
)


def looks_like_highlighted_source(text: str) -> bool:
    """粗判文本是否含 PHP 高亮 HTML 特征（避免对普通页面误清洗）。"""
    if not text:
        return False
    low = text.lower()
    # 高亮 HTML 必须有 <span style="color 包裹 + PHP 标签实体
    span_hits = low.count('<span style="color:')
    return span_hits >= 2 and ('&lt;?php' in low or 'highlight_file' in low)


def clean_highlighted_source(text: str) -> str:
    """把 PHP 语法高亮 HTML 还原成纯文本源码。

    处理：
      - 剥掉 <span style="..."> / </span> / <code> 等标签
      - <br /> -> 换行，&nbsp; -> 空格
      - HTML 实体解码（&lt; -> <, &gt; -> >, &amp; -> &, &quot; -> "）
    非高亮内容原样返回（trim 后）。
    """
    if not text:
        return ''
    if not looks_like_highlighted_source(text):
        return text.strip()
    out = text
    # 1) 块级换行
    out = re.sub(r'(?i)<br\s*/?>', '\n', out)
    # 2) 去掉所有 <span ...> 与 </span>（含样式属性）
    out = re.sub(r'(?i)<span[^>]*>', '', out)
    out = re.sub(r'(?i)</span\s*>', '', out)
    # 3) 去掉其它残留标签（<code>、<pre>、<div> 等，保留其内容）
    out = re.sub(r'(?s)<[^>]+>', '', out)
    # 4) 空白实体
    out = out.replace('&nbsp;', ' ').replace('&#160;', ' ')
    # 5) HTML 实体解码（&lt; -> < 等）
    out = _html.unescape(out)
    # 6) 清理：去掉行尾空白、合并连续空行
    lines = [ln.rstrip() for ln in out.splitlines()]
    cleaned: list[str] = []
    prev_blank = False
    for ln in lines:
        if not ln.strip():
            if prev_blank:
                continue
            prev_blank = True
        else:
            prev_blank = False
        cleaned.append(ln)
    return '\n'.join(cleaned).strip()
