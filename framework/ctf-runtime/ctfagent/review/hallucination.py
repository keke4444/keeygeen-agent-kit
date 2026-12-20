"""反幻觉 review：猜测不能直接升级成最终 flag"""
from __future__ import annotations
import re
from typing import Any


# 默认兜底：必须形如 prefix{...}，括号内 4-200 个允许字符
_DEFAULT_FLAG_RE = re.compile(
    r'^[A-Za-z0-9_]{1,33}\{[A-Za-z0-9_\-!@#$%^&*+=:.,/\\?<>\[\]\(\) ]{4,200}\}$'
)

# 括号内容必须至少有 4 个允许字符（复用默认正则的 inner 部分）：
# 即便题目 description 给出 flag{ 前缀，`flag{}`/`flag{ab}` 这类空壳也不放行
_INNER_CONTENT_RE = re.compile(
    r'\{[A-Za-z0-9_\-!@#$%^&*+=:.,/\\?<>\[\]\(\) ]{4,200}\}$'
)

# 明显不是 flag 的关键字（典型猜测/中文短语/通用词），命中即拒。
# 英文 token 整词匹配（\b），避免把 "samples"、"example" 等正常 flag 内容误杀；
# 中文 token 无词边界，保留子串匹配。
_ASCII_BAD_TOKEN_RE = re.compile(
    r'\b(?:guess|todo|flag_value|unknown|placeholder|todoflag|example|demo|sample)\b',
    re.IGNORECASE,
)
_CJK_BAD_TOKENS = ('猜测', '占位', '示例')

# 图像来源软校验：仅当内文是纯 hex 时才进入可疑判定
_HEX_INNER_RE = re.compile(r'^[0-9a-fA-F]{4,}$')

# 内文含真控制字符（换行/制表符等），或字面转义序列（\n \t \r 两个字符）的
# 候选都不是 flag 文本。LLM 输出 JSON 时把 strings 乱码里的换行转义成字面
# "\\n"，会恰好落入 _DEFAULT_FLAG_RE 的允许字符类而被误接受（llama-pwn 假 flag 实证）。
_CONTROL_CHARS_RE = re.compile(r'[\x00-\x1f\x7f]')
_ESCAPED_SEQ_RE = re.compile(r'\\[ntr]')


def validate_flag_candidate(candidate: str, challenge: dict[str, Any],
                            source: str = 'text') -> dict[str, Any]:
    desc = (challenge.get('description') or '').lower()
    allowed: list[str] = []
    if 'flag{' in desc:
        allowed.append('flag{')
    if 'pwnstars{' in desc or 'pwnsatrs{' in desc:
        allowed += ['Pwnstars{', 'Pwnsatrs{']

    if not candidate:
        return {'ok': False, 'reason': 'empty_candidate', 'allowed': allowed}

    cand = candidate.strip()
    if "..." in cand or "…" in cand or re.search(r"\{(?:0x)?[xX*?._ -]+\}", cand):
        return {"ok": False, "reason": "placeholder_or_incomplete", "allowed": allowed}
    if _ASCII_BAD_TOKEN_RE.search(cand) or any(tok in cand for tok in _CJK_BAD_TOKENS):
        return {'ok': False, 'reason': 'matches_bad_token', 'allowed': allowed}

    # 控制字符/转义文本不是 flag：先于格式正则检查，避免字面 \n 被当作合法内文字符
    if _CONTROL_CHARS_RE.search(cand) or _ESCAPED_SEQ_RE.search(cand):
        return {'ok': False, 'reason': 'escaped_or_control_text', 'allowed': allowed}

    if allowed:
        if not any(cand.startswith(p) for p in allowed):
            return {'ok': False, 'reason': 'format_mismatch', 'allowed': allowed}
        # description 给了前缀也不能跳过 inner 严格校验（`flag{xy}` 漏检修复）
        if not _INNER_CONTENT_RE.search(cand):
            return {'ok': False, 'reason': 'inner_pattern_mismatch', 'allowed': allowed}
    else:
        if not _DEFAULT_FLAG_RE.match(cand):
            return {'ok': False, 'reason': 'default_pattern_mismatch', 'allowed': allowed}

    inner = cand.split('{', 1)[1].rstrip('}') if '{' in cand else ''
    if inner and len(set(inner)) <= 2:
        return {'ok': False, 'reason': 'low_entropy_inner', 'allowed': allowed}

    # 软校验（soft validation）：只有图像来源（vision/ocr）的 hex 内文参与可疑判定。
    # 文本来源（strings/tail_decode/文本解析）永不标可疑，避免误伤合法短 hex flag。
    suspicious = False
    suspicion_reasons: list[str] = []
    if source in ('vision', 'ocr') and inner and _HEX_INNER_RE.match(inner):
        # 字体陷阱（0/8、5/S 等）无法靠枚举混淆字符穷尽：图像来源的 hex flag 一律要求
        # ≥2 次独立读图确认。实测 Agnes 读 misc14 把两个 0 都自信读成 8，产物是干净的
        # 32-hex（不含 [Oo0lI1]），若不一律标可疑，会被当正确答案直接提交。
        suspicious = True
        suspicion_reasons.append('图像来源 hex 内文需≥2次独立读图确认（字体 0/8 陷阱，单次自信误读可伪装成干净 32-hex）')
        if len(inner) != 32:
            suspicion_reasons.append(f'图像来源 hex 内文长度 {len(inner)}≠32，疑似 OCR 漏读/多读')
        if re.search(r'[Oo0lI1]', inner):
            suspicion_reasons.append('内文含易混淆字符 0/8、1/l、O/0，需重读确认')

    return {
        'ok': True, 'reason': 'accepted', 'allowed': allowed,
        'suspicious': suspicious, 'suspicion_reasons': suspicion_reasons,
    }
