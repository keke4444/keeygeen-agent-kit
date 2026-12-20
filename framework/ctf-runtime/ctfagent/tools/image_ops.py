"""图片机械操作：从容器里抠内嵌 JPEG、放大、OCR 兜底。

这里只做纯体力活（模型没法自己稳定做的部分），不涉及任何 LLM 规则：
- ``carve_jpegs``：扫描 FFD8FF 把文件里所有 JPEG（含 Exif 缩略图 / Photoshop 预览）切出来
- ``extract_embedded_images``：抠图 + 放大写 scratch 目录，返回结构化清单
- ``ocr_image``：tesseract 多倍放大识别，作为无多模态模型时的兜底
"""
from __future__ import annotations

import hashlib
import io
import math
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

_SOI = b'\xff\xd8\xff'
_SOF_MARKERS = (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF)
_SKIP_SOF_MARKERS = (0xC4, 0xC8, 0xCC)  # DHT / JPG / DAC


def _find_eoi(data: bytes, start: int) -> int:
    """从 start 起找 FFD9 EOI，跳过 FF00 填充字节与 RST 标记。"""
    i = start
    n = len(data)
    while i + 1 < n:
        if data[i] != 0xFF:
            i += 1
            continue
        nxt = data[i + 1]
        if nxt == 0x00 or 0xD0 <= nxt <= 0xD7:  # 填充字节 / RST0-7
            i += 2
            continue
        if nxt == 0xD9:
            return i + 2
        i += 2
    return n


def _jpeg_dimensions(data: bytes, start: int) -> tuple[int, int]:
    """从 JPEG 头解析 SOF 得 (width, height)；找不到返回 (0,0)。"""
    i = start + 2  # 跳过 SOI
    n = len(data)
    while i + 3 < n:
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker in _SOF_MARKERS:
            return (
                int.from_bytes(data[i + 7:i + 9], 'big'),
                int.from_bytes(data[i + 5:i + 7], 'big'),
            )
        if marker == 0xDA or marker == 0xD9:  # SOS / EOI：没有 SOF
            return 0, 0
        seg_len = int.from_bytes(data[i + 2:i + 4], 'big')
        i += 2 + max(2, seg_len)
    return 0, 0


def _parse_outer_jpeg(data: bytes) -> tuple[list[tuple[int, int, str]], int | None, int]:
    """结构化解析外层 JPEG：返回 (APP 段 [(start,end,label)], SOS 偏移, 主图 EOI)。

    主图 EOI 不能靠裸扫 FFD9（会撞上内嵌缩略图/预览自己的 EOI），必须：
    按段长走到 SOS，再从熵数据里找真正的 FFD9。
    """
    apps: list[tuple[int, int, str]] = []
    i = 2  # 跳过 SOI
    n = len(data)
    sos: int | None = None
    while i + 3 < n and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xDA:
            sos = i
            break
        if marker == 0xD9:
            return apps, None, i + 2  # 无 SOS 直接结束
        seg_len = int.from_bytes(data[i + 2:i + 4], 'big')
        if seg_len < 2:
            break
        if 0xE0 <= marker <= 0xEF:
            num = marker - 0xE0
            label = {1: 'APP1:Exif', 13: 'APP13:Photoshop'}.get(num, f'APP{num}')
            apps.append((i, i + 2 + seg_len, label))
        i += 2 + seg_len
    if sos is None:
        return apps, None, n
    return apps, sos, _find_eoi(data, sos + 2)


def carve_jpegs(data: bytes) -> list[dict[str, Any]]:
    """扫描文件里所有 JPEG（FFD8FF→FFD9），返回 {offset,end,width,height,source_segment}。

    - 主图：按结构解析（分段长 → SOS → 熵数据 EOI），不会吞掉内嵌图。
    - 内嵌图：在 header 的 APP 段 payload 里扫 FFD8FF；熵数据里的假阳性跳过。
    - 主图 EOI 之后的附加 JPEG（binwalk 型拼接）也会被扫到。
    """
    apps, sos, main_end = _parse_outer_jpeg(data)
    width, height = _jpeg_dimensions(data, 0)
    carved: list[dict[str, Any]] = [{
        'offset': 0, 'end': main_end, 'width': width, 'height': height,
        'source_segment': 'main',
    }]
    i = 3
    while True:
        idx = data.find(_SOI, i)
        if idx == -1:
            break
        if idx != 0:
            end = _find_eoi(data, idx + 2)
            in_entropy = sos is not None and sos < idx < main_end
            if not in_entropy:  # header 内嵌图 / EOI 后附加图
                # 去重只跟已抠出的内嵌图比较（主图范围覆盖整个文件，不能挡内嵌图）
                if not any(c['offset'] <= idx < c['end'] for c in carved[1:]):
                    label = 'unknown'
                    for seg_start, seg_end, seg_label in apps:
                        if seg_start < idx < seg_end:
                            label = seg_label
                            break
                    carved.append({
                        'offset': idx, 'end': end,
                        'width': _jpeg_dimensions(data, idx)[0],
                        'height': _jpeg_dimensions(data, idx)[1],
                        'source_segment': label,
                    })
        i = idx + 3
    return carved


def upscale_for_reading(img: Image.Image, scale: int | None = None,
                        min_height: int = 200, max_width: int = 16000) -> Image.Image:
    """最近邻放大；保证放大后高度 ≥ min_height（小预览图 24px 高 → 8~9x）。

    同时限制放大后宽度 ≤ max_width，防止对已放大图二次放大出病态超大图
    （OCR 吃不下 59000px 宽就静默返回空）。
    """
    w, h = img.size
    factor = max(int(scale or 8), 1)
    if min_height and h * factor < min_height:
        factor = max(factor, math.ceil(min_height / max(1, h)))
    if max_width and w * factor > max_width:
        factor = max(1, max_width // max(1, w))
    if factor == 1:
        return img
    return img.resize((w * factor, h * factor), Image.NEAREST)


def _save_carved(blob: bytes, dst: Path, src_stem: str, offset: int,
                 width: int, height: int, scale: int, min_height: int) -> dict[str, Any] | None:
    """把单张 JPEG 放大后落盘为 PNG，返回图片条目；解码失败返回 None。"""
    try:
        im = Image.open(io.BytesIO(blob))
        im.load()
    except Exception:
        return None
    w0, h0 = width or im.size[0], height or im.size[1]
    up = upscale_for_reading(im, scale=scale, min_height=min_height)
    # 文件名带 scale：不同放大倍数重读会产生不同路径，让循环能发起"第二次独立读图"
    name = f'{src_stem}_{offset:05x}_{w0}x{h0}_x{scale}'
    out = dst / f'{name}.png'
    up.save(out, 'PNG')
    sw, sh = up.size
    return {
        'path': str(out),
        'name': name,
        'offset': offset,
        'width': w0,
        'height': h0,
        'scaled_width': sw,
        'scaled_height': sh,
        'scale_factor': sw // max(1, w0) if w0 else scale,
    }


def extract_embedded_images(src: str | Path, scratch_dir: str | Path,
                            scale: int = 8, min_height: int = 200) -> dict[str, Any]:
    """从文件里抠出所有内嵌 JPEG（含主图）并放大保存，返回结构化清单。

    - 主路径：扫描 FFD8FF 切 JPEG（可捕获 Exif 缩略图、Photoshop 预览等内嵌图）。
    - 互补：exiftool -b -ThumbnailImage / -PreviewImage（在 PATH 时），按字节哈希去重；
      缺失或失败不影响主路径。
    """
    src_p = Path(src)
    if not src_p.is_file():
        return {'ok': False, 'error': 'file_not_found', 'path': str(src_p)}
    scratch = Path(scratch_dir) if scratch_dir else src_p.parent
    embedded_dir = scratch / 'embedded'
    embedded_dir.mkdir(parents=True, exist_ok=True)

    data = src_p.read_bytes()
    seen: set[str] = set()
    images: list[dict[str, Any]] = []
    for c in carve_jpegs(data):
        blob = data[c['offset']:c['end']]
        digest = hashlib.sha256(blob).hexdigest()
        if digest in seen:
            continue
        seen.add(digest)
        item = _save_carved(blob, embedded_dir, src_p.stem, c['offset'],
                            c['width'], c['height'], scale, min_height)
        if item is None:
            continue
        item['source_segment'] = c['source_segment']
        item['original_size'] = len(blob)
        item['relative'] = str(Path(item['path']).relative_to(scratch.parent))
        images.append(item)

    exif_items: list[dict[str, Any]] = []
    if shutil.which('exiftool'):
        for tag, seg in (('ThumbnailImage', 'APP1:Exif'), ('PreviewImage', 'APP13:Photoshop')):
            try:
                r = subprocess.run(['exiftool', '-b', f'-{tag}', str(src_p)],
                                   capture_output=True, timeout=30)
            except Exception:
                continue
            if r.returncode != 0 or not r.stdout:
                continue
            digest = hashlib.sha256(r.stdout).hexdigest()
            if digest in seen:
                continue
            seen.add(digest)
            item = _save_carved(r.stdout, embedded_dir, src_p.stem, -1,
                                0, 0, scale, min_height)
            if item is None:
                continue
            item['source_segment'] = seg
            item['original_size'] = len(r.stdout)
            item['relative'] = str(Path(item['path']).relative_to(scratch.parent))
            item['offset'] = -1  # 无偏移（exiftool 导出）
            images.append(item)
            exif_items.append({'tag': tag, 'path': item['path']})

    images.sort(key=lambda item: item.get('offset', -1))
    return {
        'ok': True,
        'source': str(src_p),
        'scratch_dir': str(embedded_dir),
        'count': len(images),
        'images': images,
        'exiftool': exif_items or None,
        'note': '' if images else 'no_embedded_jpeg_found',
    }


def ocr_image(path: str | Path, scale: int = 8, min_height: int = 200,
              psms: tuple[int, ...] = (7, 6)) -> dict[str, Any]:
    """tesseract OCR 兜底：放大 + 原色/反色变体 + 多 PSM，去重合并。"""
    tess = shutil.which('tesseract')
    if not tess:
        return {'ok': False, 'error': 'tesseract_not_available', 'available': False}
    try:
        im = Image.open(path)
        im.load()
    except Exception as exc:
        return {'ok': False, 'error': f'image_open_failed:{exc}', 'available': True}
    up = upscale_for_reading(im, scale=scale, min_height=min_height)
    variants: list[Image.Image] = [up, ImageOps.invert(up.convert('RGB'))]
    texts: list[str] = []
    for variant in variants:
        fd, tmp = tempfile.mkstemp(suffix='.png')
        os.close(fd)
        try:
            variant.save(tmp, 'PNG')
            for psm in psms:
                try:
                    r = subprocess.run([tess, tmp, 'stdout', '--psm', str(psm)],
                                       capture_output=True, timeout=60)
                    text = r.stdout.decode('utf-8', errors='replace').strip()
                    if text and text not in texts:
                        texts.append(text)
                except Exception:
                    continue
        finally:
            try:
                os.unlink(tmp)
            except OSError:
                pass
    return {'ok': True, 'text': '\n'.join(texts), 'available': True}


def _glyph_segments(im: Image.Image, threshold: int = 128) -> tuple[int, int, list[tuple[int, int]]]:
    """按列间隙把图片切成字符段，返回 (top, bottom, [(x0,x1),...])。

    同一套逻辑已在 misc14 预览上实测：41 字符与候选串精确对齐。
    """
    W, H = im.size
    px = im.load()
    row_ink = [sum(1 for x in range(W) if px[x, y] < threshold) for y in range(H)]
    top = next((y for y in range(H) if row_ink[y] > 0), None)
    bottom = next((y for y in range(H - 1, -1, -1) if row_ink[y] > 0), None)
    if top is None or bottom is None or bottom - top < 3:
        return top or 0, bottom or 0, []
    col_ink = [sum(1 for y in range(top, bottom + 1) if px[x, y] < threshold) for x in range(W)]
    segs: list[tuple[int, int]] = []
    in_char = False
    start = 0
    for x in range(W):
        if col_ink[x] > 0 and not in_char:
            in_char, start = True, x
        elif col_ink[x] == 0 and in_char:
            in_char = False
            segs.append((start, x - 1))
    if in_char:
        segs.append((start, W - 1))
    merged: list[tuple[int, int]] = []
    for seg in segs:
        if merged and seg[1] - seg[0] + 1 <= 2:  # 过窄段是字符内空隙，并入前一段
            merged[-1] = (merged[-1][0], seg[1])
        else:
            merged.append(seg)
    return top, bottom, merged


def verify_zero_eight(preview_path: str | Path, candidate: str,
                      threshold: int = 128, min_mid_ink: float = 0.45) -> dict[str, Any]:
    """像素级 0/8 核对：vision/OCR 把 0 误读成 8 的字体陷阱的机械纠正。

    前提（misc14 实测）：该字体 0 中间行实心（左右两侧都有墨，bothEdges=True），
    8 中间行边缘镂空（至少一行单侧无墨，bothEdges=False）。而 0/8 的中段最小墨量
    0.50 显著高于 6(0.38) 及 c/s/o/w/e(≤0.29)，可安全筛出"只有 0/8 才可能"的字形。

    流程：
    1. 按列间隙切字形，要求字形数量 == candidate 字符数（否则无法对齐，返回空纠正）
    2. 对 candidate 中每个 0/8 位置量 bothEdges 与 minMid
    3. minMid < min_mid_ink（字形不像 0/8）→ 跳过，不误改
    4. bothEdges=True → 判定 0；False → 判定 8；与 candidate 不同则记一条纠正

    返回 {'ok', 'corrections':[{position,from,to}], 'corrected': str, 'note': str}
    """
    try:
        im = Image.open(preview_path).convert('L')
        im.load()
    except Exception as exc:
        return {'ok': False, 'error': f'image_open_failed:{exc}', 'corrections': []}
    top, bottom, merged = _glyph_segments(im, threshold=threshold)
    chars = list(candidate)
    if len(merged) != len(chars):
        return {'ok': False, 'error': f'glyph_count_mismatch:{len(merged)} vs {len(chars)}',
                'corrections': []}
    if not merged:
        return {'ok': False, 'error': 'no_glyphs', 'corrections': []}
    px = im.load()
    W, H = im.size
    # 中间带：跳过上下 ~17% 的帽/底横笔行。注意必须按高度比例而非 top+1——
    # 预览图已被最近邻放大 8~9x，若只跳过 1 行，原图的顶帽行会以多行的形式
    # 溜进"中间行"，其左缘不触墨（L=False）会把实心 0 误判成镂空 8。
    ink_h = bottom - top + 1
    skip = max(1, ink_h // 6)
    mid_rows = range(top + skip, bottom - skip + 1)
    corrections: list[dict[str, Any]] = []
    for i, (x0, x1) in enumerate(merged):
        ch = chars[i]
        if ch not in '08':
            continue
        wch = x1 - x0 + 1
        if wch < 3:
            continue
        q = max(1, wch // 4)
        edge_oks: list[bool] = []
        covs: list[float] = []
        for y in mid_rows:
            seg = [px[x, y] < threshold for x in range(x0, x1 + 1)]
            edge_oks.append(any(seg[:q]) and any(seg[-q:]))
            covs.append(sum(seg) / wch)
        if not edge_oks:
            continue
        min_mid = min(covs)
        if min_mid < min_mid_ink:
            continue  # 不像 0/8（如 6/9/c/s/o），不机械下结论
        verdict = '0' if all(edge_oks) else '8'
        if verdict != ch:
            corrections.append({'position': i, 'from': ch, 'to': verdict})
    if not corrections:
        return {'ok': True, 'corrections': [], 'corrected': candidate,
                'note': 'no_08_correction'}
    chars2 = list(candidate)
    for c in corrections:
        chars2[c['position']] = c['to']
    return {'ok': True, 'corrections': corrections, 'corrected': ''.join(chars2),
            'note': f'corrected_{len(corrections)}_glyphs'}
