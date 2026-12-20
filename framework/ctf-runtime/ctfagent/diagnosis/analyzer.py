"""失败诊断：主 Agent 自己判断为什么没解出来"""
from __future__ import annotations
from pathlib import Path
from typing import Any
import re


def _attachment_types(work_dir: Path) -> list[str]:
    out = []
    att = work_dir / 'attachments'
    if not att.exists():
        return out
    for p in att.rglob('*'):
        if p.is_file():
            out.append(p.suffix.lower())
    return sorted(set(out))


def analyze_failure(challenge: dict[str, Any], result: dict[str, Any], work_dir: Path) -> dict[str, Any]:
    steps = result.get('steps_run', []) or []
    outputs = '\n'.join((s.get('output', '') or '') for s in steps)
    cat = challenge.get('category', '')
    exts = _attachment_types(work_dir)

    diag = {
        'failure_reason': 'unknown',
        'why_failed': '当前自动链路未得到 flag，且没有足够的失败分类信息。',
        'recommended_helper': '',
        'next_action': '',
        'evidence': {
            'category': cat,
            'attachment_types': exts,
            'steps': [s.get('title', '') for s in steps],
        }
    }

    # 1) 拿到候选但格式不对
    if result.get('summary') and '不符合题面 flag 格式' in result.get('summary', ''):
        diag.update({
            'failure_reason': 'candidate_not_final_flag',
            'why_failed': result.get('summary', ''),
            'recommended_helper': 'LayeredDecodeHelper',
            'next_action': '继续对候选值周围上下文做多层解码，不把凭据/口令误判为最终 flag。',
        })
        return diag

    # 2) 图片/二维码卡住
    if any(x in exts for x in ('.png', '.jpg', '.jpeg', '.gif')):
        titles = [s.get('title', '') for s in steps]
        if any('QR 识别' in t for t in titles) and (
            any('QR 参数 ' in t for t in titles) or any('QR 数字分组' in t for t in titles)
        ):
            diag.update({
                'failure_reason': 'multi_layer_obfuscation',
                'why_failed': '图片层与二维码层已突破，并已提取出参数，但参数本身仍需继续解码。',
                'recommended_helper': 'LayeredDecodeHelper',
                'next_action': '对二维码 URL 参数执行多层数字分组 / url decode / hex/base64 folding。',
            })
            return diag
        if 'QR 识别' in outputs and 'http' in outputs:
            diag.update({
                'failure_reason': 'multi_layer_obfuscation',
                'why_failed': '图片层已突破，二维码内容已拿到，但其参数仍需继续解码。',
                'recommended_helper': 'LayeredDecodeHelper',
                'next_action': '对二维码 URL 参数执行多层数字分组 / url decode / hex/base64 folding。',
            })
            return diag
        diag.update({
            'failure_reason': 'needs_protocol_parser',
            'why_failed': '图片附件已识别，但当前仅做了基础指纹，缺少更强的图片/二维码/隐写处理链。',
            'recommended_helper': 'ImageQrHelper',
            'next_action': '执行图片预处理、反色、缩放、二值化、二维码/文本块/LSB 提取。',
        })
        return diag

    # 3) pcap/pcapng 流量分析卡住
    if any(x in exts for x in ('.pcap', '.pcapng', '.cap')):
        if 'HTTP/' in outputs or '/auth/login' in outputs or 'Cookie:' in outputs:
            diag.update({
                'failure_reason': 'candidate_not_final_flag',
                'why_failed': '已经抓到 HTTP 载荷与候选凭据，但尚未判断其是否为最终 flag。',
                'recommended_helper': 'PcapHttpHelper',
                'next_action': '提取协议层字段、请求体、编码层，并按题面 flag 格式约束筛选。',
            })
            return diag
        diag.update({
            'failure_reason': 'needs_protocol_parser',
            'why_failed': '附件像是流量包，但缺少更强的协议解析器。',
            'recommended_helper': 'PcapHttpHelper',
            'next_action': '执行 HTTP/DNS/TCP 文本流提取与可疑字段重组。',
        })
        return diag

    # 4) 常见压缩/归档/多层编码
    if any(x in exts for x in ('.zip', '.rar', '.7z', '.gz', '.tar', '.bin')):
        diag.update({
            'failure_reason': 'missing_decoder',
            'why_failed': '当前仅完成初步识别，归档或二进制载荷可能仍有多层编码/截断修复需求。',
            'recommended_helper': 'LayeredDecodeHelper',
            'next_action': '尝试字节串拼接、十六进制/URL/base64/压缩层还原。',
        })
        return diag

    return diag
