"""二进制逆向语义化工具：把 nm/objdump/readelf/gdb 封装成语义接口。

修复 flower 实测缺口：Agent 用裸 ctf_run_tool 拼 CLI 参数时约一半步骤浪费在
参数格式试错（字符串 vs 数组、cwd、timeout），nm 甚至不在白名单。本模块把
参数细节收进代码，Agent 只说语义：列符号 / 反汇编函数 / 运行验证 / gdb 断点
dump / 提取数据表。全部纯 subprocess + 超时，无第三方依赖。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
import re
import shutil
import subprocess
import tempfile


# ---------------------------------------------------------------- 基础

def _which(*names: str) -> str:
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    return ''


def _run(cmd: list[str], timeout: int = 60, cwd: str = '') -> dict[str, Any]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, errors='replace',
                              timeout=timeout, cwd=cwd or None)
        return {'ok': True, 'returncode': proc.returncode,
                'stdout': proc.stdout or '', 'stderr': proc.stderr or ''}
    except FileNotFoundError:
        return {'ok': False, 'error': f'command_not_found:{cmd[0]}'}
    except subprocess.TimeoutExpired:
        return {'ok': False, 'error': 'timeout', 'stdout': '', 'stderr': ''}


# ---------------------------------------------------------------- P0: strings 智能过滤

# 高价值关键词：这些串排最前，避免被海量乱码淹没（flower 教训：moectf{ 被淹）
_HIGH_VALUE_PAT = re.compile(r'(flag|ctf|key|pass|secret|login|user|admin|correct|wrong|'
                             r'input|hint|token|auth|encrypt|decrypt|{\S*})', re.IGNORECASE)
_PRINTABLE_RE = re.compile(r'^[\x20-\x7e]{4,}$')


def _is_garbage(line: str) -> bool:
    """启发式垃圾判定：无字母纯符号、全大写汇编片段、符号占比过高且几乎无小写。"""
    alpha = sum(c.isalpha() for c in line)
    if alpha == 0:
        return True
    lower = sum(c.islower() for c in line)
    if lower == 0 and alpha >= 4 and not _HIGH_VALUE_PAT.search(line):
        return True  # AWAVAUATUSH / ]A\A] 类汇编片段
    symbol = sum((not c.isalnum()) and c not in ' _-.' for c in line)
    if symbol >= len(line) // 2 and lower < 2:
        return True
    return False


def filter_strings(lines: list[str], min_len: int = 4, limit: int = 80) -> dict[str, Any]:
    """把 strings 输出过滤成高信息串：去乱码、去重、关键词置顶。

    规则：仅保留可打印且长度>=min_len；剔除汇编噪音与纯符号行；
    含 flag/ctf/key 等关键词的串置顶并标 highlight。
    """
    seen: set[str] = set()
    kept: list[str] = []
    highlight: list[str] = []
    filtered_out = 0
    for raw in lines:
        line = raw.rstrip('\r')
        if not _PRINTABLE_RE.match(line) or len(line) < min_len:
            filtered_out += 1
            continue
        if line in seen:
            continue
        seen.add(line)
        if len(line) > 120:
            filtered_out += 1
            continue
        if _is_garbage(line):
            filtered_out += 1
            continue
        if _HIGH_VALUE_PAT.search(line):
            highlight.append(line)
        else:
            kept.append(line)
    return {
        'ok': True,
        'count': len(kept) + len(highlight),
        'highlight': highlight[:40],
        'strings': (highlight + kept)[:limit],
        'filtered_out': filtered_out,
    }


# ---------------------------------------------------------------- P1: 语义化工具

def elf_symbols(path: str, filter_: str = '', max_lines: int = 80) -> dict[str, Any]:
    """列出 ELF 符号表（nm -C）。filter 可选过滤子串（如 main/flag/solve）。"""
    p = str(Path(path))
    nm = _which('nm')
    if not nm:
        return {'ok': False, 'error': 'nm_not_available'}
    res = _run([nm, '-C', p], timeout=60)
    if not res.get('ok'):
        return res
    lines = [ln for ln in res['stdout'].splitlines() if filter_ in ln]
    shown = lines[:max_lines]
    return {'ok': True, 'tool': 'nm', 'symbols': shown,
            'count': len(shown), 'total': len(lines)}


def disasm_func(path: str, func: str = 'main', max_lines: int = 150) -> dict[str, Any]:
    """反汇编指定函数（intel 语法）。

    func 支持三种形式：
    - 地址：0x401000 或 d1c62（直接按地址反汇编，约 0x400 字节窗口）
    - C 符号：main / system（nm 精确匹配）
    - C++ 符号：rpc_server::edit_buffer（nm -C demangle 后子串匹配）

    修复 llama-pwn 硬伤：旧实现 `--disassemble={func}` 对 C++ mangled 名和
    地址都反汇编不出任何指令，且 `splitlines()[:max_lines]` 截取的是 objdump
    的 section header（`Disassembly of section .text:` 等），实际指令全被丢
    掉。现在先 nm -C 定位符号地址，再用 --start-address/--stop-address 反汇编，
    并过滤掉 section header 行，只保留真实指令。
    """
    p = str(Path(path))
    objdump = _which('objdump')
    if not objdump:
        return {'ok': False, 'error': 'objdump_not_available'}

    func = str(func).strip()
    start: int | None = None
    matched_symbol = ''

    # 1) 地址（0x 前缀或纯 hex）
    if re.match(r'^(0x)?[0-9a-fA-F]+$', func):
        start = int(func, 16) if func.lower().startswith('0x') else int(func, 16)
    else:
        # 2) nm -C 定位符号地址（精确匹配 -> 子串匹配）
        nm = _which('nm')
        if nm:
            res = _run([nm, '-C', p], timeout=60)
            lines = res.get('stdout', '').splitlines() if res.get('ok') else []
            text_syms = [ln for ln in lines if re.search(r'\s[TtWw]\s', ln)]
            # 精确匹配：demangled 名以 func 结尾或整词出现
            for ln in text_syms:
                if ln.rstrip().endswith(' ' + func) or re.search(rf'\b{re.escape(func)}\b', ln):
                    m = re.match(r'^([0-9a-fA-F]+)\s', ln.strip())
                    if m:
                        start = int(m.group(1), 16)
                        matched_symbol = ln.strip()
                        break
            # 子串匹配：C++ 完整签名里含 func 片段
            if start is None:
                for ln in text_syms:
                    if func in ln:
                        m = re.match(r'^([0-9a-fA-F]+)\s', ln.strip())
                        if m:
                            start = int(m.group(1), 16)
                            matched_symbol = ln.strip()
                            break

    if start is not None:
        res = _run([objdump, '-d', '-M', 'intel',
                    f'--start-address=0x{start:x}',
                    f'--stop-address=0x{start + 0x400:x}', p], timeout=120)
    else:
        # 兜底：--disassemble（对未 strip 的 C 符号仍可能有效）
        res = _run([objdump, '-d', '-M', 'intel', f'--disassemble={func}', p], timeout=120)

    if not res.get('ok'):
        return res
    # 只保留指令行（以 地址: 开头），过滤 section header / 空行 / 文件路径行
    disasm = [ln for ln in res['stdout'].splitlines()
              if re.match(r'^\s*[0-9a-fA-F]+:', ln)]
    shown = disasm[:max_lines]
    return {'ok': True, 'tool': 'objdump', 'func': func,
            'symbol': matched_symbol, 'start_addr': start,
            'disasm': shown, 'count': len(shown)}


def run_binary(path: str, input_text: str = '', args: list[str] | None = None,
               timeout: int = 20) -> dict[str, Any]:
    """运行二进制，stdin 注入 input_text，返回 stdout/stderr/returncode。

    核心用途：运行验证 flag 候选——把候选喂给校验型程序，输出非 Wrong! 即通过。
    遇到 PermissionError 时自动补执行权限后重试一次。
    """
    p = str(Path(path))
    cmd = [p] + [str(a) for a in (args or [])]

    def _execute() -> dict[str, Any]:
        proc = subprocess.run(cmd, input=input_text, capture_output=True,
                              text=True, errors='replace', timeout=timeout)
        return {'ok': True, 'returncode': proc.returncode,
                'stdout': proc.stdout or '', 'stderr': proc.stderr or ''}

    try:
        return _execute()
    except subprocess.TimeoutExpired:
        return {'ok': False, 'error': 'timeout', 'stdout': '', 'stderr': ''}
    except PermissionError:
        try:
            Path(p).chmod(0o755)
            return _execute()
        except OSError as exc:
            return {'ok': False, 'error': f'run_failed(permission):{exc}'}
    except OSError as exc:
        return {'ok': False, 'error': f'run_failed:{exc}', 'stdout': '', 'stderr': ''}


def _parse_hexdump_lines(text: str) -> list[tuple[int, int]]:
    """解析 hexdump 文本行（readelf -x / objdump -s 两种格式）→ [(addr, word32)]。

    兼容："  0x005d9140 4f000000 1a000000 ..." 与 " 4b8000 00000000 ..."。
    只取 8 字符 hex token（行尾 ASCII 展示列自动忽略）。
    """
    values: list[tuple[int, int]] = []
    for line in text.splitlines():
        m = re.match(r'\s*(?:0x)?([0-9a-fA-F]{4,})\s+(.*)$', line)
        if not m:
            continue
        try:
            addr = int(m.group(1), 16)
        except ValueError:
            continue
        tokens = [t for t in m.group(2).split() if re.fullmatch(r'[0-9a-fA-F]{8}', t)]
        for i, tok in enumerate(tokens[:4]):
            try:
                values.append((addr + i * 4, int.from_bytes(bytes.fromhex(tok), 'little')))
            except ValueError:
                continue
    return values


def extract_data_tables(path: str, section: str = '.data', min_len: int = 12) -> dict[str, Any]:
    """提取数据段中疑似比较表：连续 32 位小整数段（0x00-0xff）。

    同时支持 ELF（readelf -x）与 PE（objdump -s）——校验型逆向题的期望表
    通常是一段连续小整数。返回多个候选表（按长度降序）。
    """
    p = str(Path(path))
    try:
        head = Path(p).read_bytes()[:2]
    except OSError as exc:
        return {'ok': False, 'error': f'read_failed:{exc}'}

    values: list[tuple[int, int]] = []
    tool = 'readelf'
    if head == b'MZ':
        objdump = _which('objdump')
        if not objdump:
            return {'ok': False, 'error': 'objdump_not_available'}
        res = _run([objdump, '-s', '-j', section or '.data', p], timeout=60)
        if not res.get('ok'):
            return res
        values = _parse_hexdump_lines(res['stdout'])
        tool = 'objdump'
    else:
        readelf = _which('readelf')
        if not readelf:
            return {'ok': False, 'error': 'readelf_not_available'}
        res = _run([readelf, '-x', section or '.data', p], timeout=60)
        if not res.get('ok'):
            return res
        values = _parse_hexdump_lines(res['stdout'])

    # 切连续段：地址连续且值在 0x00-0xff
    tables: list[dict[str, Any]] = []
    seg: list[int] = []
    seg_addr = 0
    for addr, val in values:
        if 0 <= val <= 0xFF:
            if seg and addr == seg_addr + len(seg) * 4:
                seg.append(val)
            else:
                if len(seg) >= min_len:
                    tables.append({'addr': f'0x{seg_addr:x}', 'count': len(seg), 'values': seg})
                seg = [val]
                seg_addr = addr
        else:
            if len(seg) >= min_len:
                tables.append({'addr': f'0x{seg_addr:x}', 'count': len(seg), 'values': seg})
            seg = []
    if len(seg) >= min_len:
        tables.append({'addr': f'0x{seg_addr:x}', 'count': len(seg), 'values': seg})
    tables.sort(key=lambda t: -t['count'])
    return {'ok': True, 'tool': tool, 'section': section, 'tables': tables[:6]}


def angr_solve(path: str, find: str = '', avoid: str = '',
               stdin_len: int = 64, timeout: int = 300) -> dict[str, Any]:
    """Run angr in the tool interpreter with a real process-group timeout."""
    import json
    from .environment import tool_python, run_process
    if not find:
        return {'ok': False, 'error': 'find_address_required'}
    script = '''import json,sys
p=json.loads(sys.argv[1])
try:
 import angr
 try: import claripy
 except ImportError: from angr import claripy
 data=claripy.BVS('stdin',p['stdin_len']*8)
 project=angr.Project(p['path'],auto_load_libs=False)
 state=project.factory.entry_state(stdin=angr.SimFileStream(name='stdin',content=data,has_end=True))
 manager=project.factory.simulation_manager(state)
 manager.explore(find=int(p['find'],16),avoid=[int(p['avoid'],16)] if p['avoid'] else [],num_find=1)
 if manager.found:
  answer=manager.found[0].solver.eval(data,cast_to=bytes)
  print(json.dumps({'ok':True,'stdin':answer.decode('latin-1'),'stdin_bytes':answer.hex()}))
 else: print(json.dumps({'ok':False,'error':'angr_no_path_found','experiment_outcome':'inconclusive'}))
except Exception as e:
 print(json.dumps({'ok':False,'error':type(e).__name__+': '+str(e),'failure_kind':'environment' if isinstance(e,ImportError) else 'execution'}))
'''
    params = {'path': str(Path(path).resolve()), 'find': str(find), 'avoid': str(avoid),
              'stdin_len': max(1, min(4096, int(stdin_len)))}
    result = run_process([tool_python(), '-c', script, json.dumps(params)], timeout=max(1, min(600, int(timeout))))
    if not result['ok']:
        return {**result, 'python': tool_python()}
    try:
        return {**json.loads(result['stdout'].splitlines()[-1]), 'python': tool_python(),
                'duration_seconds': result['duration_seconds'], 'stderr': result['stderr'][-1500:]}
    except (ValueError, IndexError):
        return {**result, 'ok': False, 'error': 'invalid_angr_output'}


def gdb_dump(path: str, break_at: str = 'strcmp', input_text: str = '',
             timeout: int = 90) -> dict[str, Any]:
    """gdb 批处理：断在 break_at（符号名或 *地址），dump 参数字符串与寄存器。

    对校验型题：断在比较函数处，dump 期望值；input_text 可选（写临时文件喂 stdin）。
    """
    p = str(Path(path))
    gdb = _which('gdb')
    if not gdb:
        return {'ok': False, 'error': 'gdb_not_available'}
    script_lines = [
        'set pagination off',
        'set confirm off',
        'set print elements 0',
        f'break {break_at}',
    ]
    run_line = 'run'
    if input_text:
        with tempfile.NamedTemporaryFile('w', suffix='.in', delete=False) as tf:
            tf.write(input_text)
            input_file = tf.name
        run_line = f'run < {input_file}'
    script_lines += [
        run_line,
        'x/s $rdi',
        'x/s $rsi',
        'info registers rip rdi rsi rdx',
        'bt 3',
        'quit',
    ]
    with tempfile.NamedTemporaryFile('w', suffix='.gdb', delete=False) as tf:
        tf.write('\n'.join(script_lines))
        script_file = tf.name
    res = _run([gdb, '-batch', '-x', script_file, p], timeout=timeout)
    out = res.get('stdout', '')
    hits = out.count('Breakpoint 1')
    return {'ok': res.get('ok', False), 'tool': 'gdb', 'break_at': break_at,
            'breakpoint_hit': hits > 0, 'hits': hits,
            'output': out[:6000], 'stderr': res.get('stderr', '')[:500]}
