"""CTF 确定性工具链：高频套路的算法化实现

这些工具不依赖 LLM 猜测，用确定性算法解决常见 CTF 模式。
每个函数返回结构化结果，供 Agent 直接使用。
"""
from __future__ import annotations
import base64
import hashlib
import itertools
import re
import struct
import zlib
from pathlib import Path
from typing import Any

# =============================================================================
# 1. 编码解码类
# =============================================================================

def decode_base_family(text: str) -> dict[str, Any]:
    """尝试所有常见 Base 编码：Base16/32/58/62/64/85/91/100"""
    results = []
    text = text.strip()

    # Base64
    try:
        decoded = base64.b64decode(text).decode('utf-8', errors='replace')
        if sum(32 <= ord(c) < 127 for c in decoded) / max(1, len(decoded)) > 0.8:
            results.append({'encoding': 'base64', 'decoded': decoded})
    except: pass

    # Base32
    try:
        decoded = base64.b32decode(text.upper()).decode('utf-8', errors='replace')
        if sum(32 <= ord(c) < 127 for c in decoded) / max(1, len(decoded)) > 0.8:
            results.append({'encoding': 'base32', 'decoded': decoded})
    except: pass

    # Base16 (Hex)
    try:
        decoded = bytes.fromhex(text).decode('utf-8', errors='replace')
        if sum(32 <= ord(c) < 127 for c in decoded) / max(1, len(decoded)) > 0.8:
            results.append({'encoding': 'base16/hex', 'decoded': decoded})
    except: pass

    # Base85
    try:
        decoded = base64.b85decode(text).decode('utf-8', errors='replace')
        if sum(32 <= ord(c) < 127 for c in decoded) / max(1, len(decoded)) > 0.8:
            results.append({'encoding': 'base85', 'decoded': decoded})
    except: pass

    # 多层 Base64
    current = text
    layers = 0
    while layers < 10:
        try:
            decoded = base64.b64decode(current).decode('utf-8', errors='replace')
            if re.match(r'^[A-Za-z0-9+/=]+$', decoded) and len(decoded) > 4:
                current = decoded
                layers += 1
            else:
                if layers > 1:
                    results.append({'encoding': f'base64_x{layers}', 'decoded': decoded})
                break
        except:
            break

    # 扫描 flag 模式
    for r in results:
        m = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', r['decoded'])
        if m:
            r['flag'] = m.group(0)

    return {'ok': True, 'results': results, 'flag': next((r.get('flag') for r in results if r.get('flag')), '')}


def decode_morse(text: str) -> dict[str, Any]:
    """摩尔斯电码解码（支持 ./- 和 ●/─ 格式）"""
    MORSE = {
        '.-': 'A', '-...': 'B', '-.-.': 'C', '-..': 'D', '.': 'E',
        '..-.': 'F', '--.': 'G', '....': 'H', '..': 'I', '.---': 'J',
        '-.-': 'K', '.-..': 'L', '--': 'M', '-.': 'N', '---': 'O',
        '.--.': 'P', '--.-': 'Q', '.-.': 'R', '...': 'S', '-': 'T',
        '..-': 'U', '...-': 'V', '.--': 'W', '-..-': 'X', '-.--': 'Y',
        '--..': 'Z', '-----': '0', '.----': '1', '..---': '2', '...--': '3',
        '....-': '4', '.....': '5', '-....': '6', '--...': '7', '---..': '8',
        '----.': '9', '.-.-.-': '.', '--..--': ',', '..--..': '?',
        '.----.': "'", '-.-.--': '!', '-..-.': '/', '-.--.': '(',
        '-.--.-': ')', '.-...': '&', '---...': ':', '-.-.-.': ';',
        '-...-': '=', '.-.-.': '+', '-....-': '-', '..--.-': '_',
        '.-..-.': '"', '...-..-': '$', '.--.-.': '@', '-.-.-.': '{', '-.-.-': '}',
    }
    # 标准化
    text = text.replace('●', '.').replace('─', '-').replace('•', '.').replace('—', '-')
    text = re.sub(r'[^\.\-\s/|]', '', text)

    # 分词
    words = re.split(r'\s{2,}|[/|]', text)
    decoded_words = []
    for word in words:
        chars = word.split()
        decoded_chars = [MORSE.get(c, '?') for c in chars]
        decoded_words.append(''.join(decoded_chars))

    result = ' '.join(decoded_words)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', result)
    return {
        'ok': True, 'decoded': result,
        'flag': flag_match.group(0) if flag_match else ''
    }


def decode_brainfuck(code: str) -> dict[str, Any]:
    """Brainfuck 解释器"""
    code = re.sub(r'[^><+\-.,\[\]]', '', code)
    tape = [0] * 30000
    ptr = 0
    output = []
    i = 0
    steps = 0
    max_steps = 1000000

    # 预计算括号配对
    brackets = {}
    stack = []
    for idx, c in enumerate(code):
        if c == '[':
            stack.append(idx)
        elif c == ']':
            if stack:
                j = stack.pop()
                brackets[j] = idx
                brackets[idx] = j

    while i < len(code) and steps < max_steps:
        c = code[i]
        if c == '>':
            ptr = (ptr + 1) % 30000
        elif c == '<':
            ptr = (ptr - 1) % 30000
        elif c == '+':
            tape[ptr] = (tape[ptr] + 1) % 256
        elif c == '-':
            tape[ptr] = (tape[ptr] - 1) % 256
        elif c == '.':
            output.append(chr(tape[ptr]))
        elif c == ',':
            pass  # 不处理输入
        elif c == '[':
            if tape[ptr] == 0:
                i = brackets.get(i, i)
        elif c == ']':
            if tape[ptr] != 0:
                i = brackets.get(i, i)
        i += 1
        steps += 1

    result = ''.join(output)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', result)
    return {
        'ok': True, 'output': result, 'steps': steps,
        'flag': flag_match.group(0) if flag_match else ''
    }


def decode_zero_width(text: str) -> dict[str, Any]:
    """零宽字符隐写解码"""
    ZW_CHARS = {
        '​': '0',  # ZWSP
        '‌': '1',  # ZWNJ
        '‍': '1',  # ZWJ (有些变体)
        '⁠': '0',  # WJ
        '﻿': '1',  # BOM
    }

    # 提取零宽字符
    zw_only = ''.join(c for c in text if c in ZW_CHARS)
    if not zw_only:
        return {'ok': True, 'found': False, 'reason': 'no_zero_width_chars'}

    # 转二进制
    binary = ''.join(ZW_CHARS.get(c, '') for c in zw_only)

    # 尝试解码
    results = []

    # 8 位一组
    if len(binary) >= 8:
        chars = []
        for i in range(0, len(binary) - 7, 8):
            byte = int(binary[i:i+8], 2)
            if 32 <= byte < 127:
                chars.append(chr(byte))
        if chars:
            results.append({'method': '8bit', 'decoded': ''.join(chars)})

    # 7 位一组
    if len(binary) >= 7:
        chars = []
        for i in range(0, len(binary) - 6, 7):
            byte = int(binary[i:i+7], 2)
            if 32 <= byte < 127:
                chars.append(chr(byte))
        if chars:
            results.append({'method': '7bit', 'decoded': ''.join(chars)})

    # 扫描 flag
    for r in results:
        m = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', r['decoded'])
        if m:
            r['flag'] = m.group(0)

    return {
        'ok': True, 'found': True, 'zw_count': len(zw_only),
        'binary_length': len(binary), 'results': results,
        'flag': next((r.get('flag') for r in results if r.get('flag')), '')
    }


# =============================================================================
# 2. 古典密码类
# =============================================================================

def crack_caesar(ciphertext: str, known_prefix: str = 'flag') -> dict[str, Any]:
    """凯撒密码爆破（0-25 位移）"""
    results = []
    for shift in range(26):
        decrypted = ''
        for c in ciphertext:
            if 'a' <= c <= 'z':
                decrypted += chr((ord(c) - ord('a') - shift) % 26 + ord('a'))
            elif 'A' <= c <= 'Z':
                decrypted += chr((ord(c) - ord('A') - shift) % 26 + ord('A'))
            else:
                decrypted += c

        score = 0
        lower = decrypted.lower()
        # 英文字母频率评分
        for char in 'etaoinshrdlu':
            score += lower.count(char)
        # 检查已知前缀
        if known_prefix and known_prefix.lower() in lower:
            score += 100

        results.append({'shift': shift, 'decrypted': decrypted, 'score': score})

    results.sort(key=lambda x: x['score'], reverse=True)
    best = results[0]
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', best['decrypted'])

    return {
        'ok': True, 'best': best, 'all_results': results[:5],
        'flag': flag_match.group(0) if flag_match else ''
    }


def crack_rail_fence(ciphertext: str, max_rails: int = 10) -> dict[str, Any]:
    """栅栏密码爆破"""
    results = []

    for rails in range(2, min(max_rails + 1, len(ciphertext))):
        # 解密
        pattern = list(range(rails)) + list(range(rails - 2, 0, -1))
        cycle_len = len(pattern)

        # 计算每栏字符数
        rail_lens = [0] * rails
        for i in range(len(ciphertext)):
            rail_lens[pattern[i % cycle_len]] += 1

        # 分配字符到各栏
        rail_chars = []
        pos = 0
        for length in rail_lens:
            rail_chars.append(list(ciphertext[pos:pos + length]))
            pos += length

        # 按之字形读取
        decrypted = ''
        for i in range(len(ciphertext)):
            rail = pattern[i % cycle_len]
            if rail_chars[rail]:
                decrypted += rail_chars[rail].pop(0)

        # 评分
        score = 0
        lower = decrypted.lower()
        for char in 'etaoinshrdlu':
            score += lower.count(char)
        if re.search(r'(?i)flag|ctf|key', decrypted):
            score += 100

        results.append({'rails': rails, 'decrypted': decrypted, 'score': score})

    results.sort(key=lambda x: x['score'], reverse=True)
    best = results[0]
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', best['decrypted'])

    return {
        'ok': True, 'best': best, 'all_results': results[:5],
        'flag': flag_match.group(0) if flag_match else ''
    }


def crack_vigenere(ciphertext: str, key_lengths: list[int] = None) -> dict[str, Any]:
    """维吉尼亚密码分析（使用重合指数）"""
    if key_lengths is None:
        key_lengths = list(range(1, 21))

    # 只保留字母
    clean = ''.join(c.upper() for c in ciphertext if c.isalpha())
    if len(clean) < 20:
        return {'ok': False, 'error': 'text_too_short'}

    def ic(text: str) -> float:
        """计算重合指数"""
        n = len(text)
        if n < 2:
            return 0
        freqs = [text.count(chr(i + ord('A'))) for i in range(26)]
        return sum(f * (f - 1) for f in freqs) / (n * (n - 1)) if n > 1 else 0

    # 估计密钥长度
    key_scores = []
    for kl in key_lengths:
        groups = [clean[i::kl] for i in range(kl)]
        avg_ic = sum(ic(g) for g in groups) / kl
        key_scores.append({'key_length': kl, 'ic': avg_ic})

    key_scores.sort(key=lambda x: abs(x['ic'] - 0.068), reverse=False)
    best_kl = key_scores[0]['key_length']

    # 破解每个位置的密钥字母
    key = ''
    for i in range(best_kl):
        group = clean[i::best_kl]
        best_shift = 0
        best_chi = float('inf')
        english_freq = [0.082, 0.015, 0.028, 0.043, 0.127, 0.022, 0.020, 0.061,
                        0.070, 0.002, 0.008, 0.040, 0.024, 0.067, 0.075, 0.019,
                        0.001, 0.060, 0.063, 0.091, 0.028, 0.010, 0.024, 0.002, 0.020, 0.001]

        for shift in range(26):
            decrypted = ''.join(chr((ord(c) - ord('A') - shift) % 26 + ord('A')) for c in group)
            freqs = [decrypted.count(chr(i + ord('A'))) / len(decrypted) for i in range(26)]
            chi = sum((f - e) ** 2 / e for f, e in zip(freqs, english_freq) if e > 0)
            if chi < best_chi:
                best_chi = chi
                best_shift = shift

        key += chr(best_shift + ord('A'))

    # 解密
    decrypted = ''
    key_idx = 0
    for c in ciphertext:
        if c.isalpha():
            shift = ord(key[key_idx % len(key)]) - ord('A')
            if c.isupper():
                decrypted += chr((ord(c) - ord('A') - shift) % 26 + ord('A'))
            else:
                decrypted += chr((ord(c) - ord('a') - shift) % 26 + ord('a'))
            key_idx += 1
        else:
            decrypted += c

    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', decrypted)

    return {
        'ok': True, 'key': key, 'key_length': best_kl,
        'decrypted': decrypted, 'key_candidates': key_scores[:5],
        'flag': flag_match.group(0) if flag_match else ''
    }


def frequency_analysis(ciphertext: str) -> dict[str, Any]:
    """频率分析（替换密码辅助）"""
    # 只统计字母
    clean = ''.join(c.lower() for c in ciphertext if c.isalpha())
    if not clean:
        return {'ok': False, 'error': 'no_letters'}

    # 单字母频率
    mono_freq = {}
    for c in clean:
        mono_freq[c] = mono_freq.get(c, 0) + 1
    mono_freq = {k: v / len(clean) for k, v in sorted(mono_freq.items(), key=lambda x: -x[1])}

    # 双字母频率
    bigrams = {}
    for i in range(len(clean) - 1):
        bg = clean[i:i+2]
        bigrams[bg] = bigrams.get(bg, 0) + 1
    bigrams = dict(sorted(bigrams.items(), key=lambda x: -x[1])[:20])

    # 三字母频率
    trigrams = {}
    for i in range(len(clean) - 2):
        tg = clean[i:i+3]
        trigrams[tg] = trigrams.get(tg, 0) + 1
    trigrams = dict(sorted(trigrams.items(), key=lambda x: -x[1])[:15])

    # 英文频率参考
    english_mono = 'etaoinshrdlcumwfgypbvkjxqz'
    cipher_mono = ''.join(mono_freq.keys())

    # 简单替换建议
    substitution = {c: english_mono[i] if i < len(english_mono) else '?'
                    for i, c in enumerate(cipher_mono)}

    return {
        'ok': True, 'mono_frequency': mono_freq, 'bigrams': bigrams,
        'trigrams': trigrams, 'suggested_substitution': substitution,
        'cipher_order': cipher_mono, 'english_order': english_mono
    }


# =============================================================================
# 3. 图片隐写类
# =============================================================================

def png_crc_fix(path: Path) -> dict[str, Any]:
    """PNG 宽高 CRC 爆破修复"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    data = p.read_bytes()
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        return {'ok': False, 'error': 'not_png'}

    # 读取 IHDR
    ihdr_start = 8
    ihdr_len = struct.unpack('>I', data[ihdr_start:ihdr_start+4])[0]
    ihdr_type = data[ihdr_start+4:ihdr_start+8]
    if ihdr_type != b'IHDR' or ihdr_len != 13:
        return {'ok': False, 'error': 'invalid_ihdr'}

    ihdr_data = data[ihdr_start+8:ihdr_start+8+ihdr_len]
    stored_crc = struct.unpack('>I', data[ihdr_start+8+ihdr_len:ihdr_start+12+ihdr_len])[0]

    orig_width = struct.unpack('>I', ihdr_data[0:4])[0]
    orig_height = struct.unpack('>I', ihdr_data[4:8])[0]

    # 计算正确 CRC
    correct_crc = zlib.crc32(b'IHDR' + ihdr_data) & 0xffffffff

    if stored_crc == correct_crc:
        return {'ok': True, 'needs_fix': False, 'width': orig_width, 'height': orig_height}

    # 爆破宽高
    found = None
    for w in range(1, 4096):
        for h in range(1, 4096):
            test_ihdr = struct.pack('>II', w, h) + ihdr_data[8:]
            test_crc = zlib.crc32(b'IHDR' + test_ihdr) & 0xffffffff
            if test_crc == stored_crc:
                found = {'width': w, 'height': h}
                break
        if found:
            break

    if not found:
        return {'ok': False, 'error': 'crc_brute_failed', 'original': {'width': orig_width, 'height': orig_height}}

    # 生成修复后的文件
    fixed_ihdr = struct.pack('>II', found['width'], found['height']) + ihdr_data[8:]
    fixed_data = (data[:ihdr_start+8] + fixed_ihdr +
                  data[ihdr_start+8+ihdr_len:])

    fixed_path = p.parent / f'{p.stem}_fixed{p.suffix}'
    fixed_path.write_bytes(fixed_data)

    return {
        'ok': True, 'needs_fix': True,
        'original': {'width': orig_width, 'height': orig_height},
        'fixed': found, 'fixed_path': str(fixed_path)
    }


def lsb_extract(path: Path, bits: int = 1, channel: str = 'rgb') -> dict[str, Any]:
    """LSB 隐写提取"""
    try:
        from PIL import Image
    except ImportError:
        return {'ok': False, 'error': 'pillow_not_installed'}

    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    try:
        img = Image.open(p)
        if img.mode not in ('RGB', 'RGBA', 'L'):
            img = img.convert('RGB')
    except Exception as e:
        return {'ok': False, 'error': f'image_open_failed: {e}'}

    pixels = list(img.getdata())
    bit_string = ''
    mask = (1 << bits) - 1

    channel_map = {'r': 0, 'g': 1, 'b': 2, 'a': 3}
    channels = [channel_map[c] for c in channel.lower() if c in channel_map]

    for pixel in pixels:
        if isinstance(pixel, int):
            pixel = (pixel,)
        for ch in channels:
            if ch < len(pixel):
                bit_string += format(pixel[ch] & mask, f'0{bits}b')

    # 转字节
    byte_data = []
    for i in range(0, len(bit_string) - 7, 8):
        byte_val = int(bit_string[i:i+8], 2)
        byte_data.append(byte_val)

    raw_bytes = bytes(byte_data)

    # 尝试解码文本
    try:
        text = raw_bytes.decode('utf-8', errors='replace')
        printable = ''.join(c if 32 <= ord(c) < 127 else '.' for c in text[:2000])
    except:
        printable = ''

    # 扫描 flag
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', printable)

    # 检测文件签名
    file_sig = ''
    if raw_bytes[:4] == b'PK\x03\x04':
        file_sig = 'ZIP'
    elif raw_bytes[:3] == b'\xff\xd8\xff':
        file_sig = 'JPEG'
    elif raw_bytes[:8] == b'\x89PNG\r\n\x1a\n':
        file_sig = 'PNG'

    return {
        'ok': True, 'bits': bits, 'channels': channel,
        'extracted_bytes': len(raw_bytes),
        'text_preview': printable[:500],
        'file_signature': file_sig,
        'flag': flag_match.group(0) if flag_match else ''
    }


def exif_extract(path: Path) -> dict[str, Any]:
    """EXIF 信息提取（含隐藏数据）"""
    try:
        from PIL import Image
        from PIL.ExifTags import TAGS
    except ImportError:
        return {'ok': False, 'error': 'pillow_not_installed'}

    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    try:
        img = Image.open(p)
    except Exception as e:
        return {'ok': False, 'error': f'image_open_failed: {e}'}

    exif_data = {}
    raw_exif = img._getexif() if hasattr(img, '_getexif') and img._getexif() else {}

    for tag_id, value in raw_exif.items():
        tag = TAGS.get(tag_id, tag_id)
        if isinstance(value, bytes):
            try:
                value = value.decode('utf-8', errors='replace')
            except:
                value = value.hex()[:200]
        exif_data[tag] = str(value)[:500]

    # 检查常见隐藏位置
    hidden = []

    # ImageDescription, UserComment, XPComment, XPSubject
    for field in ['ImageDescription', 'UserComment', 'XPComment', 'XPSubject', 'Artist', 'Copyright']:
        if field in exif_data:
            content = exif_data[field]
            if re.search(r'(?i)flag|ctf|key|\{.*\}', content):
                hidden.append({'field': field, 'content': content})

    # 扫描所有字段找 flag
    all_text = ' '.join(str(v) for v in exif_data.values())
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_text)

    return {
        'ok': True, 'exif': exif_data, 'hidden_fields': hidden,
        'flag': flag_match.group(0) if flag_match else ''
    }


# =============================================================================
# 4. 压缩包类
# =============================================================================

def zip_crc_crack(path: Path, known_length: int = None, charset: str = 'printable') -> dict[str, Any]:
    """ZIP CRC32 爆破（适用于小文件内容爆破）"""
    import zipfile
    import string

    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    try:
        with zipfile.ZipFile(p) as zf:
            results = []
            for info in zf.infolist():
                if info.file_size > 6:  # CRC 爆破只适用于小文件
                    continue

                target_crc = info.CRC
                file_size = info.file_size

                if known_length:
                    file_size = known_length

                if charset == 'printable':
                    chars = string.printable.strip()
                elif charset == 'alphanumeric':
                    chars = string.ascii_letters + string.digits
                elif charset == 'digits':
                    chars = string.digits
                else:
                    chars = charset

                found = None
                for length in range(1, file_size + 1):
                    for combo in itertools.product(chars, repeat=length):
                        candidate = ''.join(combo).encode()
                        if zlib.crc32(candidate) & 0xffffffff == target_crc:
                            found = candidate.decode()
                            break
                    if found:
                        break

                results.append({
                    'filename': info.filename,
                    'crc': hex(target_crc),
                    'size': info.file_size,
                    'cracked': found
                })
    except Exception as e:
        return {'ok': False, 'error': str(e)}

    # 组合所有破解结果
    all_content = ''.join(r['cracked'] or '' for r in results)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_content)

    return {
        'ok': True, 'results': results, 'combined': all_content,
        'flag': flag_match.group(0) if flag_match else ''
    }


def archive_password_crack(path: Path, wordlist: list[str] = None, numeric_range: tuple = None) -> dict[str, Any]:
    """压缩包密码爆破"""
    import zipfile

    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    # 默认字典
    if wordlist is None:
        wordlist = [
            '', 'password', '123456', '12345678', '1234', 'qwerty', 'admin',
            'letmein', 'welcome', 'monkey', '111111', 'abc123', 'password1',
            'iloveyou', 'sunshine', 'princess', 'football', 'shadow',
        ]

    # 添加数字范围
    passwords = list(wordlist)
    if numeric_range:
        start, end = numeric_range
        width = len(str(end))
        passwords.extend(f'{i:0{width}d}' for i in range(start, end + 1))

    found_password = None

    try:
        with zipfile.ZipFile(p) as zf:
            first_file = zf.infolist()[0]

            for pwd in passwords:
                try:
                    with zf.open(first_file, pwd=pwd.encode() if pwd else None) as f:
                        f.read()  # 完整读取验证
                    found_password = pwd
                    break
                except (RuntimeError, zipfile.BadZipFile, zlib.error):
                    continue
    except Exception as e:
        return {'ok': False, 'error': str(e)}

    if found_password is None:
        return {'ok': True, 'found': False, 'tried': len(passwords)}

    # 提取内容
    extracted = []
    with zipfile.ZipFile(p) as zf:
        for info in zf.infolist():
            try:
                content = zf.read(info, pwd=found_password.encode() if found_password else None)
                text = content.decode('utf-8', errors='replace')[:2000]
                extracted.append({'filename': info.filename, 'content': text})
            except:
                pass

    all_text = ' '.join(e['content'] for e in extracted)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_text)

    return {
        'ok': True, 'found': True, 'password': found_password,
        'extracted': extracted,
        'flag': flag_match.group(0) if flag_match else ''
    }


# =============================================================================
# 5. 网络/协议类
# =============================================================================

def url_decode_chain(text: str) -> dict[str, Any]:
    """URL 多层解码"""
    from urllib.parse import unquote, unquote_plus

    results = [{'layer': 0, 'value': text}]
    current = text

    for i in range(1, 20):
        decoded = unquote_plus(current)
        if decoded == current:
            break
        results.append({'layer': i, 'value': decoded})
        current = decoded

    final = results[-1]['value']
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', final)

    return {
        'ok': True, 'layers': len(results) - 1, 'results': results,
        'final': final, 'flag': flag_match.group(0) if flag_match else ''
    }


def extract_http_data(pcap_text: str) -> dict[str, Any]:
    """从 PCAP 文本/Wireshark 导出提取 HTTP 数据"""
    # 提取 GET/POST 参数
    urls = re.findall(r'GET\s+([^\s]+)', pcap_text)
    posts = re.findall(r'POST\s+([^\s]+)', pcap_text)

    # 提取 Cookie
    cookies = re.findall(r'Cookie:\s*([^\r\n]+)', pcap_text, re.I)

    # 提取响应体中的可能 flag
    bodies = re.findall(r'\r\n\r\n([^\x00]+)', pcap_text)

    all_text = ' '.join(urls + posts + cookies + bodies)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_text)

    # Base64 内容
    b64_matches = re.findall(r'[A-Za-z0-9+/]{20,}={0,2}', all_text)
    decoded_b64 = []
    for b64 in b64_matches[:10]:
        try:
            decoded = base64.b64decode(b64).decode('utf-8', errors='replace')
            if sum(32 <= ord(c) < 127 for c in decoded) / max(1, len(decoded)) > 0.7:
                decoded_b64.append({'encoded': b64[:50], 'decoded': decoded[:200]})
        except:
            pass

    return {
        'ok': True, 'urls': urls[:20], 'posts': posts[:10],
        'cookies': cookies[:10], 'base64_decoded': decoded_b64,
        'flag': flag_match.group(0) if flag_match else ''
    }


# =============================================================================
# 6. PE/ELF 分析类
# =============================================================================

def pe_strings_analysis(path: Path, min_len: int = 6) -> dict[str, Any]:
    """PE 文件字符串分析"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    data = p.read_bytes()

    # 检查 PE 签名
    if data[:2] != b'MZ':
        return {'ok': False, 'error': 'not_pe_file'}

    # 提取 ASCII 字符串
    ascii_strings = re.findall(rb'[\x20-\x7e]{%d,}' % min_len, data)
    ascii_strings = [s.decode('ascii') for s in ascii_strings[:500]]

    # 提取 Unicode 字符串
    unicode_strings = re.findall(rb'(?:[\x20-\x7e]\x00){%d,}' % min_len, data)
    unicode_strings = [s.decode('utf-16-le', errors='replace').rstrip('\x00') for s in unicode_strings[:200]]

    # 分类
    urls = [s for s in ascii_strings if re.match(r'https?://', s)]
    paths = [s for s in ascii_strings if re.match(r'[A-Za-z]:\\|/[a-z]+/', s)]
    ips = [s for s in ascii_strings if re.match(r'\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}', s)]

    # 扫描 flag
    all_strings = ' '.join(ascii_strings + unicode_strings)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_strings)

    # 可疑字符串（密码、key 等）
    suspicious = [s for s in ascii_strings if re.search(r'(?i)password|secret|key|flag|admin|root', s)]

    return {
        'ok': True, 'ascii_count': len(ascii_strings), 'unicode_count': len(unicode_strings),
        'urls': urls[:20], 'paths': paths[:20], 'ips': ips[:10],
        'suspicious': suspicious[:30],
        'flag': flag_match.group(0) if flag_match else '',
        'sample_strings': ascii_strings[:50]
    }


# =============================================================================
# 7. 综合扫描
# =============================================================================

def auto_detect_and_solve(path: Path) -> dict[str, Any]:
    """自动检测文件类型并尝试所有相关工具"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    data = p.read_bytes()
    results = []
    flags = []

    # 检测文件类型
    file_type = 'unknown'
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        file_type = 'PNG'
    elif data[:3] == b'\xff\xd8\xff':
        file_type = 'JPEG'
    elif data[:4] == b'PK\x03\x04':
        file_type = 'ZIP'
    elif data[:2] == b'MZ':
        file_type = 'PE'
    elif data[:4] == b'\x7fELF':
        file_type = 'ELF'
    elif data[:4] == b'GIF8':
        file_type = 'GIF'

    # 根据类型执行工具
    if file_type == 'PNG':
        # PNG CRC 修复
        r = png_crc_fix(p)
        results.append({'tool': 'png_crc_fix', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

        # LSB 提取
        r = lsb_extract(p)
        results.append({'tool': 'lsb_extract', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

        # EXIF
        r = exif_extract(p)
        results.append({'tool': 'exif_extract', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

    elif file_type == 'JPEG':
        r = exif_extract(p)
        results.append({'tool': 'exif_extract', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

        r = lsb_extract(p)
        results.append({'tool': 'lsb_extract', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

    elif file_type == 'ZIP':
        r = archive_password_crack(p, numeric_range=(0, 9999))
        results.append({'tool': 'archive_password_crack', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

        r = zip_crc_crack(p)
        results.append({'tool': 'zip_crc_crack', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

    elif file_type == 'PE':
        r = pe_strings_analysis(p)
        results.append({'tool': 'pe_strings_analysis', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

    # 通用：文本内容分析
    try:
        text = data.decode('utf-8', errors='replace')

        # 零宽字符
        r = decode_zero_width(text)
        if r.get('found'):
            results.append({'tool': 'decode_zero_width', 'result': r})
            if r.get('flag'):
                flags.append(r['flag'])

        # Base 编码
        clean_text = re.sub(r'\s+', '', text)
        if re.match(r'^[A-Za-z0-9+/=]+$', clean_text[:100]):
            r = decode_base_family(clean_text)
            results.append({'tool': 'decode_base_family', 'result': r})
            if r.get('flag'):
                flags.append(r['flag'])

        # Brainfuck
        if set(text[:200]) <= set('><+-.,[]'):
            r = decode_brainfuck(text)
            results.append({'tool': 'decode_brainfuck', 'result': r})
            if r.get('flag'):
                flags.append(r['flag'])
    except:
        pass

    return {
        'ok': True, 'file_type': file_type, 'file_size': len(data),
        'results': results, 'flags': list(set(flags)),
        'primary_flag': flags[0] if flags else ''
    }
