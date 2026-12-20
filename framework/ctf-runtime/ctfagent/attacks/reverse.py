"""
attacks/reverse.py — Reverse 方向攻击模块
ELF/PE 分析 / angr 符号执行 / z3 约束求解 / 脱壳 / 反编译
"""

from __future__ import annotations
from pathlib import Path
from typing import Any
import logging
import re
import subprocess as sp
import struct
import sys

from .base import BaseAttacker, AttackPlan, AttackResult

logger = logging.getLogger("ctfagent.attacks.reverse")


from .external import run_cmd as _run_cmd


_COMMON_FLAG_LENS = (32, 16, 24, 48, 40, 20, 28, 36, 44, 56, 64, 12)
_FLAG_PATTERN_RE = re.compile(r'[A-Za-z0-9_]{2,16}\{[^.\x00-\x1f\r\n]{2,200}\}')


def _table_flag_extract(values: list[int], prefixes: list[str]) -> list[str]:
    """整表直接解密提取 flag：对常量单字节变换（xor/sub/add），
    把表还原成文本后在可打印掩码里找 `前缀{...}` 模式（`}` 收尾）。

    比窗口枚举更直接——无窗口截断问题（2048：整表 xor-42 直接露出完整 flag）。
    """
    found: list[str] = []
    for k in range(256):
        for transform_name, transform in (
            ("xor", lambda v, k: v ^ k),
            ("sub", lambda v, k: (v - k) & 0xFF),
            ("add", lambda v, k: (v + k) & 0xFF),
        ):
            chars = []
            for v in values:
                c = transform(v, k)
                chars.append(chr(c) if 0x20 <= c <= 0x7E else '.')
            text = ''.join(chars)
            for m in _FLAG_PATTERN_RE.finditer(text):
                cand = m.group(0)
                if any(p in cand for p in prefixes) or '}' in cand[-2:]:
                    if cand not in found:
                        found.append(cand)
    return found


def _table_windows(values: list[int], min_len: int = 8, max_len: int = 64, step: int = 4):
    """把数据段切成候选比较表窗口：整表 + 常见 flag 长度子窗口（去重）。

    flower 教训一：enc 表（32 值）与相邻 0 填充连成 110 值段；
    flower 教训二：固定 64 长窗口把 0 尾巴并入，合法 key 被挤没。
    因此按常见 flag 中间段长度枚举窗口 + 零值占比预筛，只有真实表窗口能产生候选。
    """
    n = len(values)
    seen: set[tuple[int, int]] = set()

    def fresh(start: int, length: int) -> bool:
        key = (start, length)
        if key in seen:
            return False
        seen.add(key)
        return True

    if min_len <= n <= max_len and fresh(0, n) and _zero_ratio(values) <= 0.6:
        yield values
    for length in _COMMON_FLAG_LENS:
        if length < min_len or length > n:
            continue
        for start in range(0, n - length + 1, step):
            if not fresh(start, length):
                continue
            win = values[start:start + length]
            if _zero_ratio(win) <= 0.6:
                yield win


def _zero_ratio(values: list[int]) -> float:
    if not values:
        return 1.0
    return sum(1 for v in values if v == 0) / len(values)


def _flag_like_score(cand: str, prefixes: list[str]) -> int:
    """静态候选评分：前缀匹配 60、结尾 } 10、含常见 flag 词 15、长度适中 10、多样性 5。"""
    score = 0
    for p in prefixes:
        if cand.startswith(p):
            score += 60
            break
    if cand.endswith('}'):
        score += 10
    low = cand.lower()
    for word in ('ctf', 'flag', 'moectf', 'master', 'win', 'secret'):
        if word in low:
            score += 15
            break
    if 12 <= len(cand) <= 48:
        score += 10
    score += min(5, len(set(cand)) // 8)
    return score


def _verify_candidate(binary: str, candidate: str, timeout: int = 20, prefix_args=None):
    """运行验证：把候选喂给二进制，程序输出裁决。返回 (passed, out_dict, printed_flag)。

    判定：输出含 flag 格式串 → 通过且以程序打印的为准；
    输出非空且不含 Wrong!/Incorrect/Error → 视为通过；
    其余不通过。
    """
    import subprocess as _sp
    try:
        cmd = list(prefix_args or []) + [binary]
        proc = _sp.run(cmd, input=candidate + '\n', capture_output=True,
                       text=True, errors='replace', timeout=timeout)
        out = {'ok': True, 'returncode': proc.returncode,
               'stdout': proc.stdout or '', 'stderr': proc.stderr or ''}
    except PermissionError:
        # 附件解压常是 644：补执行权限重试一次
        try:
            Path(binary).chmod(0o755)
            proc = _sp.run(cmd, input=candidate + '\n', capture_output=True,
                           text=True, errors='replace', timeout=timeout)
            out = {'ok': True, 'returncode': proc.returncode,
                   'stdout': proc.stdout or '', 'stderr': proc.stderr or ''}
        except OSError as exc:
            return False, {'ok': False, 'error': f'permission:{exc}'}, ''
    except _sp.TimeoutExpired:
        return False, {'ok': False, 'error': 'timeout'}, ''
    except OSError as exc:
        return False, {'ok': False, 'error': str(exc)}, ''
    text = (out.get('stdout') or '') + (out.get('stderr') or '')
    low = text.lower()
    m = re.search(r'[A-Za-z0-9_]+\{[^}\r\n\s]{2,200}\}', text)
    if m:
        return True, out, m.group(0)
    if any(w in low for w in ('wrong', 'incorrect', 'not correct', 'error', 'failed')):
        return False, out, ''
    if text.strip():
        return True, out, ''
    return False, out, ''


def _verdict_note(verdict) -> str:
    out = verdict[1]
    if out.get('error'):
        return f"错误: {out['error']}"
    text = ((out.get('stdout') or '') + (out.get('stderr') or '')).strip()
    return f"输出: {text[:80]!r}"


# ── 常见 obfuscation pattern ──
OBFUSCATION_PATTERNS = [
    (r"(call|jmp)\s+[a-f0-9]+\s*;\s*(call|jmp)\s+[a-f0-9]+", "控制流平坦化"),
    (r"push\s+[a-z]+\s*\n\s*push\s+[a-z]+\s*\n\s*pop", "push/pop 混淆"),
    (r"\b0x[0-9a-f]{8,}\s*\bxor\s*\b0x[0-9a-f]{8,}", "常量异或混淆"),
    (r"(sub|add|xor|mov)\s+[a-z0-9]+\s*,\s*\[", "间接跳转/调用"),
]


def _gen_solve_script(name: str, data: bytes, *,
                      int_constants: list[int] | None = None,
                      str_constants: list[str] | None = None) -> str:
    """生成可运行的求解脚本：嵌入真实字节/常量，尝试常见单字节变换，
    扫描可打印候选里的 flag 模式并打印（供运行后 extract_flag 抓取）。

    与旧"模板骨架"的区别：脚本里是题目附件的真实数据与真实常量，生成即运行，
    运行输出被 AttackResult.extract_flag 扫描——可重放 exploit 而非建议文本。
    """
    int_constants = int_constants or []
    str_constants = str_constants or []
    lines: list[str] = []
    lines.append(f"# 来源: {name}（自动生成的可运行求解脚本）")
    lines.append(f"INT_CONSTANTS = {int_constants}")
    lines.append(f"STR_CONSTANTS = {str_constants!r}")
    lines.append("import re")
    lines.append(r"_FLAG_RE = re.compile(r'[A-Za-z0-9_]{2,16}\{[^}\n]{2,200}\}')")
    lines.append(f"DATA = bytes.fromhex('{data.hex()}')")
    lines.append("")
    lines.append("def _check(text):")
    lines.append("    for m in _FLAG_RE.finditer(text):")
    lines.append("        print(m.group(0))")
    lines.append("")
    lines.append("_check(DATA.decode('latin-1'))")
    lines.append("for s in STR_CONSTANTS:")
    lines.append("    _check(s)")
    lines.append("# 常见单字节变换还原（xor/sub/add 全键扫描）")
    lines.append("for k in range(256):")
    lines.append("    for name_, op in (('xor', lambda v: v ^ k),")
    lines.append("                        ('sub', lambda v: (v - k) & 0xFF),")
    lines.append("                        ('add', lambda v: (v + k) & 0xFF)):")
    lines.append("        out = bytes(op(v) for v in DATA)")
    lines.append("        _check(out.decode('latin-1'))")
    lines.append("")
    return '\n'.join(lines) + '\n'


class ReverseAttacker(BaseAttacker):
    category = "Reverse"

    def analyze(self, challenge, recon=None, rag_hits=None):
        plans = []
        # 证据驱动：纳入 recon/附件/RAG，让壳、angr、z3、算法等特征也能从
        # 附件内容触发，而不是只看题面关键词。
        desc = self._evidence_text(challenge, recon, rag_hits)
        tags = " ".join(challenge.get("tags", [])).lower()

        # 1. 基础分析
        plans.append(AttackPlan(
            name="file_analysis",
            description="文件类型分析 + 指纹识别",
            priority=1,
        ))

        # 2. 脱壳检测
        if "upx" in desc or "pack" in desc or "壳" in desc:
            plans.append(AttackPlan(
                name="unpack",
                description="UPX/脱壳",
                priority=2,
            ))

        # 3. 静态分析
        plans.append(AttackPlan(
            name="static_analysis",
            description="静态分析：strings + objdump 反汇编",
            priority=3,
        ))

        # 4. 动态分析
        if "trace" in desc or "debug" in desc or "anti" in desc:
            plans.append(AttackPlan(
                name="dynamic_analysis",
                description="动态分析 / 反调试绕过",
                priority=4,
            ))

        # 5. angr 符号执行
        if "angr" in tags or "符号执行" in desc or "symbolic" in desc:
            plans.append(AttackPlan(
                name="angr_solve",
                description="angr 符号执行求解",
                priority=3,
            ))

        # 6. z3 约束求解
        if "z3" in tags or "约束" in desc or "algorithm" in desc:
            plans.append(AttackPlan(
                name="z3_solve",
                description="z3 约束求解还原算法",
                priority=3,
            ))

        # 7. 反编译
        if "ghidra" in tags or "ida" in tags:
            plans.append(AttackPlan(
                name="decompile",
                description="反编译分析",
                priority=4,
            ))

        # 8. 算法还原 + flag 求解脚本
        plans.append(AttackPlan(
            name="solve_script",
            description="生成 Python 求解脚本",
            priority=6,
        ))

        # 9. TEA 族块加密自动破解（2048 解法自动化：delta 特征 -> key/密文块 -> 变体解密）
        #    优先于 dynamic_crack：delta 常数 + 密钥 + 密文表 = "真校验函数"特征，
        #    单字节 xor 表常是游戏内线索（2048 教训：线索串骗过静态评分）。
        plans.append(AttackPlan(
            name="tea_crack",
            description="TEA/XTEA 族加密校验自动破解：扫描 delta 特征常数，枚举密钥与密文块，变体解密并用前缀/长度约束锁定 flag",
            priority=4,
        ))

        # 10. 校验型题确定性破解（P1：期望表提取 -> 逆变换 -> 运行验证闭环）
        plans.append(AttackPlan(
            name="dynamic_crack",
            description="校验型题确定性破解：提取数据段比较表，逆推常见单字节变换，运行验证 flag 候选",
            priority=5,
        ))

        return sorted(plans, key=lambda p: p.priority)

    def execute(self, plan: AttackPlan) -> AttackResult:
        res = AttackResult(plan_name=plan.name)
        handler = getattr(self, f"_exec_{plan.name}", None)
        if handler:
            try:
                handler(res, plan.args)
            except Exception as e:
                res.error = str(e)
        return res

    def _exec_file_analysis(self, res: AttackResult, args: dict):
        res.output = "=== 文件分析 ===\n"
        for f in self.attachments():
            name = f.name
            out = _run_cmd(["file", str(f)])
            res.output += f"[{name}] {out[:300]}\n"

            # 大小
            size = f.stat().st_size
            res.output += f"  大小: {size:,} bytes\n"

            # 熵值（粗略判断是否加壳/加密）
            try:
                data = f.read_bytes()
                if data:
                    freq = [0] * 256
                    for b in data:
                        freq[b] += 1
                    entropy = -sum(
                        (c / len(data)) * __import__("math").log2(c / len(data))
                        for c in freq if c
                    )
                    res.output += f"  熵值: {entropy:.2f} "
                    if entropy > 7.0:
                        res.output += "(⚠️ 高熵，可能加壳/加密)"
                    elif entropy < 5.0:
                        res.output += "(✅ 低熵，普通代码)"
                    res.output += "\n"
            except Exception:
                pass

            # 检测语言/框架
            if "ELF" in out:
                res.output += "  类型: ELF 二进制\n"
                # 架构
                if "x86-64" in out or "x86_64" in out:
                    res.output += "  架构: x86_64\n"
                elif "Intel 80386" in out or "i386" in out:
                    res.output += "  架构: x86 (32-bit)\n"
                elif "ARM" in out:
                    res.output += "  架构: ARM\n"
                elif "MIPS" in out:
                    res.output += "  架构: MIPS\n"
                # 是否动态链接
                if "dynamically linked" in out:
                    res.output += "  链接: 动态\n"
                    # 查看 libc 版本
                    libc_out = _run_cmd(["strings", str(f)])
                    for m in re.finditer(r"libc[^\s]*\.so[^\s]*", libc_out):
                        res.output += f"  libc: {m.group(0)}\n"
                else:
                    res.output += "  链接: 静态\n"

            elif "PE32" in out or "PE32+" in out:
                res.output += "  类型: PE (Windows)\n"
            elif "Java" in out or "class" in f.suffix:
                res.output += "  类型: Java class\n"
            elif "MS Excel" in out or "OLE2" in out:
                res.output += "  类型: OLE2 / Office 文档 (宏?)\n"
            elif f.suffix == ".pyc":
                res.output += "  类型: Python 字节码\n"
            elif "APK" in out or f.suffix == ".apk":
                res.output += "  类型: Android APK\n"

    def _exec_unpack(self, res: AttackResult, args: dict):
        res.output = "=== 脱壳 ===\n"
        for f in self.attachments():
            name = f.name

            # UPX
            out = _run_cmd(["upx", "-t", str(f)])
            if "[工具未找到]" in out:
                res.output += f"[{name}] UPX 未安装\n"

                # 手动检测 UPX
                data = f.read_bytes()
                if b"UPX!" in data[:0x100]:
                    res.output += f"[{name}] ⚡ 检测到 UPX! 需要 upx -d 脱壳\n"
                    res.output += f"  尝试: upx -d {name}\n"
                elif b"UPX" in data[:0x100]:
                    res.output += f"[{name}] ⚡ 疑似 UPX\n"
            else:
                if "Not packed" in out:
                    res.output += f"[{name}] 未加壳\n"
                else:
                    res.output += f"[{name}] UPX 检测:\n{out[:500]}\n"
                    res.output += f"  尝试脱壳: upx -d {name} -o {name}.unpacked\n"

    def _exec_static_analysis(self, res: AttackResult, args: dict):
        res.output = "=== 静态分析 ===\n"
        for f in self.attachments():
            name = f.name
            try:
                data = f.read_bytes()

                # strings
                strings = re.findall(rb'[\x20-\x7e]{6,}', data)
                readable = [s.decode() for s in strings]

                # flag 相关字符串
                flag_lines = [s for s in readable
                              if any(k in s.lower() for k in
                                     ["flag", "ctf", "key{", "secret", "password",
                                      "correct", "wrong", "congrat"] )]
                if flag_lines:
                    res.output += f"[{name}] flag 相关字符串:\n"
                    for l in flag_lines[:20]:
                        res.output += f"  {l}\n"
                    res.extract_flag("\n".join(flag_lines))

                # 敏感函数
                func_lines = [s for s in readable if s.lower() in
                              ["system", "exec", "eval", "puts", "printf",
                               "scanf", "gets", "strcpy", "memcpy",
                               "strcmp", "strncmp", "main", "check",
                               "verify", "decode", "encrypt"]]
                if func_lines:
                    res.output += f"[{name}] 关键函数:\n"
                    for l in func_lines[:20]:
                        res.output += f"  {l}\n"

                # 反汇编 (objdump)
                if f.suffix in ("", ".exe", ".elf") or b"ELF" in data[:4]:
                    disasm = _run_cmd(["objdump", "-d", str(f)], timeout=60)
                    if "[工具未找到]" not in disasm and disasm:
                        # 找 main / check / win 函数
                        for func_name in ["main", "check", "win", "verify",
                                          "decode", "encrypt", "validate"]:
                            for m in re.finditer(
                                    rf'<{func_name}>:', disasm, re.I):
                                # 提取函数附近代码
                                lines = disasm.splitlines()
                                idx = next(i for i, l in enumerate(lines)
                                           if func_name in l)
                                func_code = "\n".join(lines[idx:idx+30])
                                res.output += (
                                    f"\n[{name}] 函数 <{func_name}>:\n"
                                    f"{func_code[:1500]}\n"
                                )
                                break

            except Exception as e:
                res.output += f"[{name}] 分析错误: {e}\n"

    def _exec_z3_solve(self, res: AttackResult, args: dict):
        """z3 约束求解脚本生成"""
        res.output = """=== z3 求解器 ===

当你遇到密文/算法逆向，需要反推输入时，用 z3：

from z3 import *

# 示例：已知 flag 经过某种变换后等于密文
# flag[i] = cipher[i] ^ key[i]

cipher = bytes.fromhex("...")
flag_len = len(cipher)

solver = Solver()
flag = [BitVec(f'f{i}', 8) for i in range(flag_len)]

# 约束：可打印字符
for c in flag:
    solver.add(c >= 0x20, c <= 0x7e)

# 或者有更具体的约束...
# solver.add(flag[0] == ord('f'))
# solver.add(flag[1] == ord('l'))

# 算法约束
# for i in range(flag_len):
#     solver.add(flag[i] ^ key[i] == cipher[i])

if solver.check() == sat:
    m = solver.model()
    flag_str = ''.join(chr(m[f].as_long()) for f in flag)
    print(f"Flag: {flag_str}")
else:
    print("无解")
"""

    def _exec_angr_solve(self, res: AttackResult, args: dict):
        """angr 符号执行求解脚本生成"""
        res.output = """=== angr 符号执行 ===

当你知道程序验证 flag 的地址，可以用 angr 自动找输入：

import angr

# 加载二进制
proj = angr.Project('./challenge', auto_load_libs=False)

# 找到验证成功/失败的地址
addr_find = 0x401234   # 成功路径
addr_avoid = 0x401567  # 失败路径

# 从入口开始符号执行
state = proj.factory.entry_state()
simgr = proj.factory.simulation_manager(state)
simgr.explore(find=addr_find, avoid=addr_avoid)

if simgr.found:
    found = simgr.found[0]
    flag = found.posix.dumps(0)  # stdin
    print(f"Flag: {flag}")
else:
    print("未找到路径")

注意:
- angr 适合路径不多的题目
- 可配合 `find` 和 `avoid` 参数定向搜索
- 对有反调试/反符号执行的程序效果差
"""

    def _exec_dynamic_crack(self, res: AttackResult, args: dict):
        """校验型题确定性破解：期望表提取 → 常见单字节变换逆推 → 运行验证。

        无需 LLM、无需去花。对「输入经变换后与数据段常量表逐字节比较」的题目，
        直接枚举 xor/sub/add 单字节变换，用 flag 前缀与结尾约束筛选候选，
        再喂给二进制做运行验证（程序自己裁决对错），闭环可靠不误报。
        """
        from ..tools.binary import extract_data_tables, filter_strings, run_binary

        # 找可分析的二进制附件：ELF（可运行验证）+ PE/MZ（仅静态评分）
        elfs: list[Path] = []
        pes: list[Path] = []
        for f in self.attachments():
            if not f.is_file():
                continue
            try:
                head = f.read_bytes()[:2]
            except OSError:
                continue
            if head == b"\x7f":
                elfs.append(f)
            elif head == b"MZ":
                pes.append(f)

        if not elfs and not pes:
            res.output = "未找到 ELF/PE 附件，跳过确定性破解。"
            return

        outputs: list[str] = []
        prefixes = ["moectf{", "ctfshow{", "ectfshow{", "flag{", "ctf{", "d3ctf{", "nctf{"]

        for elf in elfs:
            # 1) strings 找前缀线索
            try:
                sres = _run_cmd(["strings", "-n", "4", str(elf)], timeout=60)
                filtered = filter_strings(sres.splitlines() if isinstance(sres, str) else [], min_len=4)
                hits = filtered.get('highlight', [])
            except Exception:
                hits = []
            found_prefixes = [p for p in prefixes if any(p in h for h in hits)]
            outputs.append(f"[{elf.name}] strings 高价值串: {hits[:12]}")

            # 2) 数据段比较表
            tables = extract_data_tables(str(elf), section='.data').get('tables', [])
            outputs.append(f"[{elf.name}] 数据表候选: "
                           f"{[{'addr': t['addr'], 'count': t['count']} for t in tables]}")

            for table in tables:
                values = table['values']
                if len(values) < 8:
                    continue
                # 滑动窗口：enc 表常与相邻数据连成超长段（flower：110 值含 32 值真表）
                for win in _table_windows(values):
                    if self._crack_window(res, outputs, elf, win, found_prefixes, prefixes):
                        return

        # PE 附件：无 wine 无法运行验证 → 静态评分候选（前缀+结尾约束、可打印、多样性）
        for pe in pes:
            outputs.append(f"[{pe.name}] PE 附件（无可执行验证环境，走静态评分）")
            try:
                sres = _run_cmd(["strings", "-n", "4", str(pe)], timeout=60)
                filtered = filter_strings(sres.splitlines() if isinstance(sres, str) else [], min_len=4)
                hits = filtered.get('highlight', [])
            except Exception:
                hits = []
            pe_prefixes = [p for p in prefixes if any(p in h for h in hits)]
            outputs.append(f"[{pe.name}] strings 高价值串: {hits[:12]}")
            tables = extract_data_tables(str(pe), section='.data').get('tables', [])
            # 优先整表直接解密提取完整 flag（2048 模式：整表 xor 出 moectf{...}）
            for table in tables:
                extracted = _table_flag_extract(table['values'], pe_prefixes or prefixes)
                if extracted:
                    for cand in extracted:
                        outputs.append(f"[{pe.name}] 整表解密提取: {cand!r}")
                    # 前缀匹配锁定唯一真 flag（strings 已知前缀；垃圾候选不含前缀）
                    matched = [c for c in extracted
                               if any(c.startswith(p) for p in (pe_prefixes or prefixes))]
                    if len(matched) == 1 and matched[0].endswith('}'):
                        res.flag = matched[0]
                        res.output = '\n'.join(outputs) + \
                            f"\n✅ 静态解密提取: {matched[0]!r}（PE 无运行验证，已提交软校验）"
                        return
                    if matched:
                        best_flag = max(matched, key=len)
                        if best_flag.endswith('}'):
                            res.flag = best_flag
                            res.output = '\n'.join(outputs) + \
                                f"\n✅ 静态解密提取（前缀匹配最优）: {best_flag!r}"
                            return
            best: list[tuple[int, str, str]] = []  # (score, label, cand)
            for table in tables:
                for win in _table_windows(table['values']):
                    for item in self._static_candidates(win, pe_prefixes or prefixes):
                        label, cand = item.split(':', 1)
                        score = _flag_like_score(cand, pe_prefixes or prefixes)
                        best.append((score, label, cand))
            best.sort(key=lambda t: -t[0])
            seen_cands: set[str] = set()
            unique = []
            for score, label, cand in best[:20]:
                if cand in seen_cands:
                    continue
                seen_cands.add(cand)
                unique.append((score, label, cand))
            if unique:
                top = unique[0]
                outputs.append(f"[{pe.name}] 最佳静态候选（评分 {top[0]}，变换 {top[1]}）: {top[2]!r}")
                for score, label, cand in unique[1:6]:
                    outputs.append(f"  候选({score}): {cand!r}")
                # 高置信唯一解：评分>=阈值且明显高于次优 → 提交（review 软闸门把关）
                if top[0] >= 8 and (len(unique) == 1 or top[0] - unique[1][0] >= 4):
                    res.flag = top[2]
                    res.output = '\n'.join(outputs) + f"\n✅ 静态破解候选: {top[2]!r}（PE 无运行验证，已提交软校验）"

        res.output = '\n'.join(outputs) + "\n未找到通过运行验证的候选。"
        return

    def _exec_tea_crack(self, res: AttackResult, args: dict):
        """TEA 族块加密校验自动破解（无 IDA/LLM，纯特征扫描 + 变体解密）。"""
        from ..tools.binary import filter_strings
        from ..tools.tea_crack import tea_family_crack

        outputs: list[str] = []
        prefixes = ["moectf{", "ctfshow{", "ectfshow{", "flag{", "ctf{", "d3ctf{", "nctf{"]
        for f in self.attachments():
            if not f.is_file():
                continue
            try:
                sres = _run_cmd(["strings", "-n", "4", str(f)], timeout=60)
                filtered = filter_strings(sres.splitlines() if isinstance(sres, str) else [], min_len=4)
                hits = filtered.get('highlight', [])
            except Exception:
                hits = []
            local_prefixes = [p for p in prefixes if any(p in h for h in hits)] or prefixes
            outputs.append(f"[{f.name}] strings 前缀线索: {local_prefixes[:5]}")
            r = tea_family_crack(str(f), prefixes=local_prefixes)
            outputs.append(f"[{f.name}] tea_crack: {r.get('error') or r.get('flag') or '(无)'}")
            if r.get('notes'):
                outputs.append(f"  notes: {' | '.join(r['notes'][:3])}")
            if r.get('ok') and r.get('flag'):
                res.flag = r['flag']
                res.output = '\n'.join(outputs) + (
                    f"\n✅ TEA 族解密: {r['flag']!r}\n"
                    f"候选: {r.get('candidates', [])[:5]}"
                )
                return
        res.output = '\n'.join(outputs) + "\nTEA 族破解未命中。"
        return

    def _crack_window(self, res, outputs, elf, values, found_prefixes, prefixes) -> bool:
        """对单个候选表窗口跑变换枚举 + 运行验证。返回是否已出 flag。"""
        candidates = self._static_candidates(values, found_prefixes or prefixes)
        outputs.append(f"[{elf.name}] 窗口({len(values)}值) 候选数: {len(candidates)}")
        for item in candidates[:40]:
            label, cand = item.split(':', 1)
            # 运行验证：程序自己裁决（表可能只是 flag 中间段，拼前缀/结尾多探测）
            probes = [cand, cand + '}']
            for p in (found_prefixes or prefixes[:3]):
                probes.append(p + cand + '}')
            for probe in dict.fromkeys(probes):
                verdict = _verify_candidate(str(elf), probe)
                if verdict[0]:
                    final = verdict[2] or probe
                    res.flag = final
                    res.output = '\n'.join(outputs) + (
                        f"\n✅ 运行验证通过: 输入 {probe!r}（变换 {label}）\n"
                        f"程序输出: {verdict[1].get('stdout', '')[:300]}\n"
                    )
                    return True
            outputs.append(f"  试 {label} -> {_verdict_note(verdict)}")
        return False

    @staticmethod
    def _static_candidates(values: list[int], prefixes: list[str]) -> list[str]:
        """变换枚举 + 可打印/多样性过滤，返回 f'{变换}-{k}:{cand}' 列表。

        常量单字节（xor/sub/add）+ 位置递增单字节（覆盖 flower 的 enc[i]=c^(k0+i)）。
        """
        candidates: list[str] = []
        transform_sets = (
            [("xor", lambda v, i, k: v ^ k),
             ("sub", lambda v, i, k: (v - k) & 0xFF),
             ("add", lambda v, i, k: (v + k) & 0xFF)],
            [("xor_pos", lambda v, i, k: v ^ ((k + i) & 0xFF)),
             ("add_pos", lambda v, i, k: (v - ((k + i) & 0xFF)) & 0xFF),
             ("sub_pos", lambda v, i, k: (v + ((k + i) & 0xFF)) & 0xFF)],
        )
        for transform_group in transform_sets:
            for transform_name, transform in transform_group:
                for k in range(256):
                    chars = []
                    ok = True
                    for i, v in enumerate(values):
                        c = transform(v, i, k)
                        if not 0x20 <= c <= 0x7E:
                            ok = False
                            break
                        chars.append(chr(c))
                    if not ok:
                        continue
                    if len(set(chars)) < 4:
                        continue  # 低信息（0x00 填充区伪候选）
                    candidates.append(f"{transform_name}-{k}:{''.join(chars)}")
        return candidates

    def _exec_solve_script(self, res: AttackResult, args: dict):
        """生成可运行的 Python 求解脚本，在本机运行并从输出提取 flag（闭环）。

        治本：旧实现只输出"模板文本"，Solver 产出的是建议而非可重放 exploit——
        复杂题最后一公里（能分析但产不出可执行脚本）因此断掉。现在把附件中提取的
        真实常量/数据表写进一段可运行脚本，用 subprocess 实际执行，再用
        AttackResult.extract_flag 从运行输出抓 flag。生成即运行即验证。
        """
        import subprocess as _sp2
        outputs: list[str] = ["=== Python 求解脚本（可运行，已在本机执行验证）==="]
        scripts_written = 0
        # 收集附件里的真实字节/常量作为脚本输入
        for f in self.attachments():
            if not f.is_file():
                continue
            try:
                data = f.read_bytes()
            except OSError as exc:
                outputs.append(f"# 读取 {f.name} 失败: {exc}")
                continue
            if not data:
                continue
            int_constants = [int(x, 16) for x in re.findall(rb'0x[0-9a-fA-F]{4,}', data)][:16]
            str_constants = [s.decode(errors='replace') for s in re.findall(rb'[\x20-\x7e]{8,}', data)][:16]
            script = _gen_solve_script(
                f.name, data[:4096],
                int_constants=int_constants, str_constants=str_constants,
            )
            script_path = Path(self.work_dir) / f'solve_{f.stem or "bin"}.py'
            try:
                script_path.write_text(script, encoding='utf-8')
                scripts_written += 1
            except OSError as exc:
                outputs.append(f"# 写入脚本失败: {exc}")
                continue
            try:
                proc = _sp2.run(
                    [sys.executable, str(script_path)],
                    capture_output=True, text=True, errors='replace', timeout=60,
                )
            except Exception as exc:
                outputs.append(f"[{f.name}] 运行求解脚本失败: {exc}")
                continue
            run_out = (proc.stdout or '') + '\n' + (proc.stderr or '')
            outputs.append(f"[{f.name}] 已生成 {script_path.name} 并运行（rc={proc.returncode}）")
            hit = res.extract_flag(run_out)
            if hit:
                outputs.append(f"✅ 运行求解脚本提取到 flag: {hit!r}")
                res.flag = hit
                res.success = True
                res.artifacts.append(str(script_path))
                res.output = '\n'.join(outputs)
                return
            # 未直接命中 flag 也保留脚本产物与可打印输出供后续分析
            printable = '\n'.join(
                ln for ln in (proc.stdout or '').splitlines()
                if any(0x20 <= ord(ch) <= 0x7e for ch in ln)
            )
            if printable:
                outputs.append(printable[:1200])
        if scripts_written == 0:
            outputs.append("无附件可生成求解脚本。")
        res.artifacts.extend([str(p) for p in Path(self.work_dir).glob('solve_*.py')])
        res.output = '\n'.join(outputs)

    def _exec_decompile(self, res: AttackResult, args: dict):
        """反编译分析"""
        res.output = "=== 反编译 ===\n"
        for f in self.attachments():
            name = f.name
            out = _run_cmd(["file", str(f)])
            if "ELF" in out or "PE" in out:
                # 尝试用 Ghidra headless
                ghidra = _run_cmd(["ghidra", "--version"])
                if "[工具未找到]" not in ghidra:
                    res.output += f"[{name}] Ghidra 可用，可 headless 反编译:\n"
                    res.output += f"  analyzeHeadless . tmp -import {name} -postscript AnalyzeScript.java\n"
                else:
                    res.output += f"[{name}] Ghidra 未安装，建议手动分析\n"

                # 尝试 objdump 看 C 函数签名
                symbols = _run_cmd(["nm", str(f)])
                if "[工具未找到]" not in symbols:
                    funcs = [l for l in symbols.splitlines()
                             if " T " in l or " t " in l]
                    if funcs:
                        res.output += f"  函数 ({len(funcs)}):\n"
                        for func in funcs[:20]:
                            res.output += f"    {func}\n"

                # 导出动态符号
                dyn = _run_cmd(["objdump", "-T", str(f)])
                if "[工具未找到]" not in dyn:
                    dyn_syms = [l for l in dyn.splitlines()
                                if "DF" in l or "OF" in l]
                    if dyn_syms:
                        res.output += f"  动态符号 ({len(dyn_syms)}):\n"
                        for s in dyn_syms[:15]:
                            res.output += f"    {s.strip()}\n"
