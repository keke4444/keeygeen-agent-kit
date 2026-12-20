"""CTF 系统工具包装器：调用 Kali 上的专业工具

这些函数包装了系统级 CTF 工具，提供结构化输出。
"""
from __future__ import annotations
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Any

def _run(cmd: list[str], timeout: int = 60, cwd: str = None, input_data: bytes = None) -> dict:
    """执行命令并返回结构化结果"""
    try:
        result = subprocess.run(
            cmd, capture_output=True, timeout=timeout, cwd=cwd, input=input_data
        )
        return {
            'ok': result.returncode == 0,
            'returncode': result.returncode,
            'stdout': result.stdout.decode('utf-8', errors='replace')[:50000],
            'stderr': result.stderr.decode('utf-8', errors='replace')[:5000],
        }
    except subprocess.TimeoutExpired:
        return {'ok': False, 'error': 'timeout', 'timeout': timeout}
    except FileNotFoundError:
        return {'ok': False, 'error': f'command_not_found: {cmd[0]}'}
    except Exception as e:
        return {'ok': False, 'error': str(e)}


# =============================================================================
# 文件分析工具
# =============================================================================

def binwalk_extract(path: str, extract: bool = True) -> dict[str, Any]:
    """使用 binwalk 分析和提取嵌入文件"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    # 先扫描
    scan_result = _run(['binwalk', str(p)])

    extracted_files = []
    if extract:
        # 提取到临时目录
        extract_dir = p.parent / f'_{p.stem}_extracted'
        extract_result = _run(['binwalk', '-e', '-C', str(extract_dir), str(p)], timeout=120)

        if extract_dir.exists():
            for f in extract_dir.rglob('*'):
                if f.is_file():
                    extracted_files.append({
                        'path': str(f),
                        'name': f.name,
                        'size': f.stat().st_size
                    })

    # 扫描 flag
    all_text = scan_result.get('stdout', '')
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_text)

    return {
        'ok': True,
        'scan_output': scan_result.get('stdout', ''),
        'extracted_files': extracted_files[:50],
        'extracted_count': len(extracted_files),
        'flag': flag_match.group(0) if flag_match else ''
    }


def foremost_extract(path: str) -> dict[str, Any]:
    """使用 foremost 恢复/提取文件"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    output_dir = p.parent / f'_{p.stem}_foremost'
    output_dir.mkdir(exist_ok=True)

    result = _run(['foremost', '-i', str(p), '-o', str(output_dir), '-T'], timeout=180)

    extracted_files = []
    if output_dir.exists():
        for f in output_dir.rglob('*'):
            if f.is_file() and f.name != 'audit.txt':
                extracted_files.append({
                    'path': str(f),
                    'name': f.name,
                    'size': f.stat().st_size,
                    'type': f.parent.name
                })

    return {
        'ok': True,
        'output_dir': str(output_dir),
        'extracted_files': extracted_files[:50],
        'extracted_count': len(extracted_files)
    }


def exiftool_full(path: str) -> dict[str, Any]:
    """使用 exiftool 提取完整元数据"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    result = _run(['exiftool', '-json', str(p)])

    if not result['ok']:
        return result

    try:
        metadata = json.loads(result['stdout'])
        if metadata:
            metadata = metadata[0]
    except:
        metadata = {'raw': result['stdout']}

    # 扫描 flag
    all_text = json.dumps(metadata, ensure_ascii=False)
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_text)

    # 检查可疑字段
    suspicious = {}
    for key, value in metadata.items():
        if isinstance(value, str) and re.search(r'(?i)flag|ctf|key|secret|password', str(value)):
            suspicious[key] = value

    return {
        'ok': True,
        'metadata': metadata,
        'suspicious': suspicious,
        'flag': flag_match.group(0) if flag_match else ''
    }


def strings_extract(path: str, min_len: int = 6, encoding: str = 'all') -> dict[str, Any]:
    """使用 strings 提取字符串"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    cmd = ['strings', '-n', str(min_len)]
    if encoding == 'unicode':
        cmd.extend(['-e', 'l'])  # Little-endian 16-bit

    cmd.append(str(p))
    result = _run(cmd)

    if not result['ok']:
        return result

    lines = result['stdout'].split('\n')

    # 分类
    urls = [l for l in lines if re.match(r'https?://', l)]
    paths = [l for l in lines if re.match(r'[A-Za-z]:\\|/[a-z]+/', l)]
    emails = [l for l in lines if re.search(r'[\w.-]+@[\w.-]+\.\w+', l)]
    suspicious = [l for l in lines if re.search(r'(?i)password|secret|key|flag|admin|root', l)]

    # 扫描 flag
    all_text = result['stdout']
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', all_text)

    return {
        'ok': True,
        'total_strings': len(lines),
        'urls': urls[:20],
        'paths': paths[:20],
        'emails': emails[:10],
        'suspicious': suspicious[:30],
        'sample': lines[:100],
        'flag': flag_match.group(0) if flag_match else ''
    }


# =============================================================================
# 隐写工具
# =============================================================================

def steghide_extract(path: str, password: str = '', try_empty: bool = True) -> dict[str, Any]:
    """使用 steghide 提取隐藏数据"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    # 先尝试获取信息
    info_result = _run(['steghide', 'info', str(p), '-p', ''], input_data=b'n\n')

    extracted_file = p.parent / f'_{p.stem}_steghide_out'

    # 尝试提取
    passwords_to_try = []
    if password:
        passwords_to_try.append(password)
    if try_empty:
        passwords_to_try.extend(['', 'password', '123456', 'secret', 'admin'])

    extract_result = None
    used_password = None

    for pwd in passwords_to_try:
        result = _run([
            'steghide', 'extract', '-sf', str(p),
            '-p', pwd, '-xf', str(extracted_file), '-f'
        ])
        if result['ok'] or 'wrote extracted data' in result.get('stdout', '').lower():
            extract_result = result
            used_password = pwd
            break

    extracted_content = ''
    if extracted_file.exists():
        try:
            extracted_content = extracted_file.read_text(errors='replace')[:5000]
        except:
            extracted_content = extracted_file.read_bytes()[:1000].hex()

    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', extracted_content)

    return {
        'ok': extract_result is not None and extract_result.get('ok', False),
        'info': info_result.get('stdout', ''),
        'password_used': used_password,
        'extracted_file': str(extracted_file) if extracted_file.exists() else None,
        'extracted_content': extracted_content,
        'flag': flag_match.group(0) if flag_match else ''
    }


def zsteg_analyze(path: str) -> dict[str, Any]:
    """使用 zsteg 分析 PNG/BMP 隐写"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    # 基本分析
    result = _run(['zsteg', str(p)])

    if not result['ok']:
        # 尝试详细模式
        result = _run(['zsteg', '-a', str(p)])

    output = result.get('stdout', '')

    # 解析结果
    findings = []
    for line in output.split('\n'):
        if line.strip() and ':' in line:
            parts = line.split(':', 1)
            if len(parts) == 2:
                channel = parts[0].strip()
                data = parts[1].strip()
                if len(data) > 2 and not data.startswith('..'):
                    findings.append({'channel': channel, 'data': data[:500]})

    # 扫描 flag
    flag_match = re.search(r'(?i)(?:flag|ctf|key)\{[^}]+\}', output)

    return {
        'ok': True,
        'raw_output': output[:10000],
        'findings': findings[:30],
        'flag': flag_match.group(0) if flag_match else ''
    }


def stegsolve_channels(path: str) -> dict[str, Any]:
    """分离图片各通道（Python 实现，类似 stegsolve）"""
    try:
        from PIL import Image
    except ImportError:
        return {'ok': False, 'error': 'pillow_not_installed'}

    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    try:
        img = Image.open(p)
        if img.mode not in ('RGB', 'RGBA'):
            img = img.convert('RGB')
    except Exception as e:
        return {'ok': False, 'error': f'image_open_failed: {e}'}

    output_dir = p.parent / f'_{p.stem}_channels'
    output_dir.mkdir(exist_ok=True)

    saved_files = []

    # 分离通道
    if img.mode == 'RGBA':
        r, g, b, a = img.split()
        channels = {'red': r, 'green': g, 'blue': b, 'alpha': a}
    else:
        r, g, b = img.split()
        channels = {'red': r, 'green': g, 'blue': b}

    for name, channel in channels.items():
        out_path = output_dir / f'{name}.png'
        channel.save(out_path)
        saved_files.append(str(out_path))

    # 提取各 bit 平面
    import numpy as np
    arr = np.array(img)

    for bit in range(8):
        for i, color in enumerate(['red', 'green', 'blue']):
            if i < arr.shape[2]:
                bit_plane = ((arr[:, :, i] >> bit) & 1) * 255
                bit_img = Image.fromarray(bit_plane.astype(np.uint8))
                out_path = output_dir / f'{color}_bit{bit}.png'
                bit_img.save(out_path)
                saved_files.append(str(out_path))

    return {
        'ok': True,
        'output_dir': str(output_dir),
        'saved_files': saved_files,
        'file_count': len(saved_files)
    }


# =============================================================================
# 密码破解工具
# =============================================================================

def john_crack(hash_file: str, format_type: str = None, wordlist: str = None) -> dict[str, Any]:
    """使用 John the Ripper 破解密码"""
    p = Path(hash_file)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    cmd = ['john']
    if format_type:
        cmd.extend(['--format=' + format_type])
    if wordlist:
        cmd.extend(['--wordlist=' + wordlist])
    cmd.append(str(p))

    result = _run(cmd, timeout=300)

    # 获取破解结果
    show_result = _run(['john', '--show', str(p)])

    cracked = []
    for line in show_result.get('stdout', '').split('\n'):
        if ':' in line and not line.startswith('0 password'):
            cracked.append(line.strip())

    return {
        'ok': True,
        'output': result.get('stdout', ''),
        'cracked': cracked,
        'cracked_count': len(cracked)
    }


def hashcat_identify(hash_str: str) -> dict[str, Any]:
    """识别哈希类型"""
    # 常见哈希模式
    patterns = {
        r'^[a-f0-9]{32}$': [('MD5', 0), ('NTLM', 1000), ('MD4', 900)],
        r'^[a-f0-9]{40}$': [('SHA1', 100)],
        r'^[a-f0-9]{64}$': [('SHA256', 1400)],
        r'^[a-f0-9]{128}$': [('SHA512', 1700)],
        r'^\$1\$': [('MD5crypt', 500)],
        r'^\$5\$': [('SHA256crypt', 7400)],
        r'^\$6\$': [('SHA512crypt', 1800)],
        r'^\$2[ayb]\$': [('bcrypt', 3200)],
        r'^\$apr1\$': [('Apache MD5', 1600)],
    }

    hash_str = hash_str.strip().lower()

    matches = []
    for pattern, types in patterns.items():
        if re.match(pattern, hash_str, re.I):
            matches.extend(types)

    return {
        'ok': True,
        'hash': hash_str,
        'length': len(hash_str),
        'possible_types': matches if matches else [('Unknown', -1)]
    }


# =============================================================================
# 二进制分析工具
# =============================================================================

def objdump_disasm(path: str, section: str = '.text', func: str = None) -> dict[str, Any]:
    """使用 objdump 反汇编"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    cmd = ['objdump', '-d', '-M', 'intel']
    if section:
        cmd.extend(['-j', section])
    cmd.append(str(p))

    result = _run(cmd)

    if not result['ok']:
        return result

    output = result['stdout']

    # 如果指定了函数，只返回该函数
    if func:
        func_pattern = rf'<{re.escape(func)}>:.*?(?=\n\n|\n[0-9a-f]+ <|\Z)'
        match = re.search(func_pattern, output, re.DOTALL)
        if match:
            output = match.group(0)

    # 扫描可疑字符串
    suspicious = re.findall(r'(?:flag|password|key|secret)[^\n]*', output, re.I)

    return {
        'ok': True,
        'disassembly': output[:30000],
        'suspicious': suspicious[:20],
        'lines': len(output.split('\n'))
    }


def gdb_analyze(path: str, commands: list[str] = None) -> dict[str, Any]:
    """使用 GDB 分析二进制"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    if commands is None:
        commands = [
            'info functions',
            'info variables',
            'disass main',
            'quit'
        ]

    gdb_script = '\n'.join(commands)

    result = _run(
        ['gdb', '-batch', '-ex', 'set pagination off', '-x', '/dev/stdin', str(p)],
        input_data=gdb_script.encode(),
        timeout=60
    )

    return {
        'ok': result['ok'],
        'output': result.get('stdout', ''),
        'stderr': result.get('stderr', '')
    }


# =============================================================================
# RSA 工具
# =============================================================================

def rsa_analyze(n: int = None, e: int = None, c: int = None,
                p: int = None, q: int = None, d: int = None,
                pubkey_file: str = None) -> dict[str, Any]:
    """RSA 分析和攻击"""
    import math

    result = {'ok': True, 'attacks_tried': [], 'solutions': []}

    # 如果提供了公钥文件，尝试解析
    if pubkey_file:
        try:
            from Crypto.PublicKey import RSA
            with open(pubkey_file, 'rb') as f:
                key = RSA.import_key(f.read())
                n = key.n
                e = key.e
                result['parsed_pubkey'] = {'n': n, 'e': e, 'bits': key.size_in_bits()}
        except Exception as ex:
            result['pubkey_error'] = str(ex)

    if n is None:
        return {'ok': False, 'error': 'n is required'}

    result['n'] = n
    result['e'] = e
    result['n_bits'] = n.bit_length()

    # 检查是否是小 n（可以直接分解）
    if n.bit_length() <= 64:
        result['attacks_tried'].append('small_n_factorization')
        # 简单的试除法
        for i in range(2, min(1000000, int(math.isqrt(n)) + 1)):
            if n % i == 0:
                p = i
                q = n // i
                result['solutions'].append({
                    'method': 'trial_division',
                    'p': p, 'q': q
                })
                break

    # 检查 e=1
    if e == 1:
        result['attacks_tried'].append('e_equals_1')
        if c is not None:
            result['solutions'].append({
                'method': 'e_equals_1',
                'plaintext': c
            })

    # 检查 e=3 小指数攻击
    if e and e <= 5 and c is not None:
        result['attacks_tried'].append('small_e')
        # 尝试直接开 e 次方
        def iroot(n, k):
            lo, hi = 0, n
            while lo < hi:
                mid = (lo + hi) // 2
                if pow(mid, k) < n:
                    lo = mid + 1
                else:
                    hi = mid
            return lo

        m = iroot(c, e)
        if pow(m, e) == c:
            result['solutions'].append({
                'method': 'small_e_root',
                'plaintext': m,
                'plaintext_hex': hex(m)
            })

    # 如果有 p 和 q，计算 d
    if p and q:
        phi = (p - 1) * (q - 1)
        if e:
            try:
                d = pow(e, -1, phi)
                result['computed_d'] = d
                if c:
                    m = pow(c, d, n)
                    result['decrypted'] = m
                    # 尝试转换为文本
                    try:
                        m_bytes = m.to_bytes((m.bit_length() + 7) // 8, 'big')
                        result['decrypted_text'] = m_bytes.decode('utf-8', errors='replace')
                    except:
                        pass
            except:
                pass

    return result


# =============================================================================
# 综合自动分析
# =============================================================================

def full_ctf_scan(path: str) -> dict[str, Any]:
    """对文件进行全面 CTF 扫描"""
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found'}

    results = []
    flags = []

    # 1. 基本文件信息
    data = p.read_bytes()
    file_info = {
        'name': p.name,
        'size': len(data),
        'magic': data[:16].hex()
    }

    # 2. exiftool
    r = exiftool_full(str(p))
    results.append({'tool': 'exiftool', 'result': r})
    if r.get('flag'):
        flags.append(r['flag'])

    # 3. strings
    r = strings_extract(str(p))
    results.append({'tool': 'strings', 'result': r})
    if r.get('flag'):
        flags.append(r['flag'])

    # 4. binwalk
    r = binwalk_extract(str(p), extract=True)
    results.append({'tool': 'binwalk', 'result': r})
    if r.get('flag'):
        flags.append(r['flag'])

    # 5. 根据文件类型执行特定工具
    if data[:8] == b'\x89PNG\r\n\x1a\n' or data[:3] == b'\xff\xd8\xff':
        # 图片文件
        r = zsteg_analyze(str(p))
        results.append({'tool': 'zsteg', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

        r = steghide_extract(str(p))
        results.append({'tool': 'steghide', 'result': r})
        if r.get('flag'):
            flags.append(r['flag'])

    elif data[:2] == b'MZ' or data[:4] == b'\x7fELF':
        # 可执行文件
        r = objdump_disasm(str(p))
        results.append({'tool': 'objdump', 'result': r})

    return {
        'ok': True,
        'file_info': file_info,
        'results': results,
        'flags': list(set(flags)),
        'primary_flag': flags[0] if flags else ''
    }
