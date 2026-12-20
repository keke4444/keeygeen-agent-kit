"""图片编码：把磁盘图片转成 LLM 消息可用的 base64 data URI。

多模态通道的公共编码层：OpenAI 用 ``image_url`` content part，Anthropic 用
``image`` block，两者都需要 base64。编码失败返回 None，单个坏图不炸整条消息。
"""
from __future__ import annotations

import base64
import io
from pathlib import Path
from typing import Any


def encode_image_bytes(
    path: str | Path,
    max_side: int = 4096,
    jpeg_quality: int = 88,
) -> tuple[str, str] | None:
    """把图片编码为 ``(mime, base64)``。

    - 按最长边缩到 ``max_side``（长条图如 412x24 放大后基本不缩，保证可读）。
    - 统一转 RGB 后按 JPEG 编码，返回 ``image/jpeg``。
    - 解码失败 / 不是可读图片 → 返回 ``None``（调用方跳过该图）。
    """
    try:
        from PIL import Image
    except ImportError:  # pragma: no cover
        return None
    try:
        with Image.open(path) as im:
            im = im.convert('RGB')  # 丢弃 alpha，JPEG 不支持
            w, h = im.size
            if max_side and max(w, h) > max_side:
                k = max_side / max(w, h)
                im = im.resize(
                    (max(1, int(w * k)), max(1, int(h * k))), Image.LANCZOS
                )
            buf = io.BytesIO()
            im.save(buf, format='JPEG', quality=jpeg_quality)
            b64 = base64.b64encode(buf.getvalue()).decode('ascii')
            return 'image/jpeg', b64
    except Exception:
        return None


def image_url_part(path: str | Path, max_side: int = 4096) -> dict[str, Any] | None:
    """OpenAI 兼容 ``image_url`` content part；编码失败返回 None。"""
    encoded = encode_image_bytes(path, max_side=max_side)
    if encoded is None:
        return None
    mime, b64 = encoded
    return {'type': 'image_url', 'image_url': {'url': f'data:{mime};base64,{b64}'}}


def anthropic_image_part(path: str | Path, max_side: int = 4096) -> dict[str, Any] | None:
    """Anthropic ``image`` block；编码失败返回 None。"""
    encoded = encode_image_bytes(path, max_side=max_side)
    if encoded is None:
        return None
    mime, b64 = encoded
    return {
        'type': 'image',
        'source': {'type': 'base64', 'media_type': mime, 'data': b64},
    }
