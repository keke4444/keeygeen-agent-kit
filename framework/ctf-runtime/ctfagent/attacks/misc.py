"""
attacks/misc.py — Misc 方向攻击模块
远程交互 / 多层解码 / QR码 / Esolang 执行 / 通用自动化
"""

from __future__ import annotations
from pathlib import Path
from typing import Any
import base64
import logging
import re
import socket
import subprocess as sp
import time

from .base import BaseAttacker, AttackPlan, AttackResult, FLAG_RE

logger = logging.getLogger("ctfagent.attacks.misc")


from .external import run_cmd as _run_cmd


# ── 多层解码 ──
def _try_decode(text: str, max_depth: int = 10) -> list[dict]:
    """递归尝试多层解码"""
    results = []
    current = text.strip()

    for _depth in range(max_depth):
        decoded = False
        orig = current

        # URL decode
        if "%" in current:
            try:
                from urllib.parse import unquote
                dec = unquote(current)
                if dec != current:
                    results.append({"type": "urldecode", "value": dec[:500]})
                    current = dec
                    decoded = True
            except Exception:
                pass

        # Hex
        hs = re.sub(r'[^0-9a-fA-F]', '', current)
        if len(hs) >= 4 and len(hs) % 2 == 0:
            try:
                dec = bytes.fromhex(hs).decode("utf-8", errors="replace")
                results.append({"type": "hex", "value": dec[:500]})
                current = dec
                decoded = True
            except Exception:
                pass

        # Base64
        compact = re.sub(r'[^A-Za-z0-9+/=]', '', current)
        if len(compact) >= 8:
            for pad in (0, 1, 2, 3):
                try:
                    raw = base64.b64decode(compact)
                    dec = raw.decode("utf-8", errors="replace")
                    if any(c.isprintable() for c in dec[:50]):
                        results.append({"type": "base64", "value": dec[:500]})
                        current = dec
                        decoded = True
                        break
                except Exception:
                    try:
                        raw = base64.b64decode(compact + "=" * pad)
                        dec = raw.decode("utf-8", errors="replace")
                        results.append({"type": "base64", "value": dec[:500]})
                        current = dec
                        decoded = True
                        break
                    except Exception:
                        pass

        # Base32
        try:
            dec = base64.b32decode(current.upper()).decode("utf-8", errors="replace")
            results.append({"type": "base32", "value": dec[:500]})
            current = dec
            decoded = True
        except Exception:
            pass

        # 没解码就停止
        if not decoded or current == orig:
            break

        if _depth >= max_depth - 1:
            results.append({"type": f"final", "value": current[:500]})

    return results


# ── Esolang 运行时检测 ──
ESOLANG_RUNNERS: dict[str, list[str]] = {
    "py": ["python3"],
    "bf": ["bf"],           # Brainfuck
    "ook": ["ook"],         # Ook!
    "lua": ["lua"],
    "js": ["node"],
    "rb": ["ruby"],
    "pl": ["perl"],
    "php": ["php"],
    "hs": ["runhaskell"],
}


class MiscAttacker(BaseAttacker):
    category = "Misc"

    def analyze(self, challenge, recon=None, rag_hits=None):
        plans = []
        desc = (challenge.get("description") or "").lower()
        tags = " ".join(challenge.get("tags", [])).lower()

        # 1. 编码/解码
        encode_kw = ["encode", "decode", "base64", "hex", "base32", "base58",
                     "cipher", "crypt", "encrypt", "编码", "解码"]
        if any(k in desc or k in tags for k in encode_kw):
            plans.append(AttackPlan(
                name="multi_decode",
                description="多层编码解码",
                priority=1,
            ))

        # 2. QR / 图片
        img_kw = ["qr", "二维码", "barcode", "条形码", "image"]
        if any(k in desc or k in tags for k in img_kw) or \
           any(f.suffix in (".png", ".jpg", ".jpeg", ".bmp", ".gif")
               for f in self.attachments()):
            plans.append(AttackPlan(
                name="qrcode",
                description="QR 码/条形码识别",
                priority=2,
            ))

        # 3. 远程交互
        remote_kw = ["nc", "connect", "remote", "socket", "tcp", "netcat",
                     "server", "port", "连接", "远程"]
        if any(k in desc or k in tags for k in remote_kw):
            plans.append(AttackPlan(
                name="remote_interact",
                description="远程服务交互",
                priority=3,
            ))

        # 4. Esolang
        esolang_kw = ["brainfuck", "bf", "ook", "esolang", "piet", "whitespace",
                      "malbolge", "befunge"]
        if any(k in desc or k in tags for k in esolang_kw):
            plans.append(AttackPlan(
                name="esolang",
                description="Esolang 代码执行",
                priority=2,
            ))

        # 5. 算法/脚本执行
        algo_kw = ["script", "code", "run", "execute", "python", "shell",
                    "计算", "脚本"]
        if any(k in desc or k in tags for k in algo_kw):
            plans.append(AttackPlan(
                name="code_execution",
                description="代码/算法执行",
                priority=3,
            ))

        # 6. 通用分析
        plans.append(AttackPlan(
            name="general_analysis",
            description="通用分析：strings + 附件检测",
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

    def _exec_multi_decode(self, res: AttackResult, args: dict):
        res.output = "=== 多层编码解码 ===\n"
        for f in self.attachments():
            try:
                text = f.read_text(encoding="utf-8", errors="replace")
            except Exception:
                text = f.read_bytes().decode(errors="replace")

            results = _try_decode(text)
            for r in results:
                res.output += f"[{r['type']}] {r['value'][:200]}\n"
                res.extract_flag(r["value"])

            # flag 可能在多层解码后的最终结果中
            if results:
                final = results[-1]["value"]
                res.extract_flag(final)

    def _exec_qrcode(self, res: AttackResult, args: dict):
        res.output = "=== QR 码识别 ===\n"
        for f in self.attachments():
            if f.suffix not in (".png", ".jpg", ".jpeg", ".bmp", ".gif"):
                continue
            try:
                import cv2
                img = cv2.imread(str(f), cv2.IMREAD_GRAYSCALE)
                if img is None:
                    res.output += f"[{f.name}] 无法读取图片\n"
                    continue
                det = cv2.QRCodeDetector()
                for im in (img, 255 - img):
                    for scale in (1, 2, 3, 4, 6, 8):
                        if scale != 1:
                            h, w = im.shape
                            im2 = cv2.resize(im, (w * scale, h * scale),
                                            interpolation=cv2.INTER_NEAREST)
                        else:
                            im2 = im
                        val, pts, _ = det.detectAndDecode(im2)
                        if val:
                            res.output += f"[{f.name}] ⚡ QR 解码成功!\n"
                            res.output += f"  内容: {val}\n"
                            res.extract_flag(val)
                            return
                res.output += f"[{f.name}] QR 解码失败\n"
            except ImportError:
                res.output += f"[{f.name}] 需要 cv2: pip install opencv-python-headless\n"
                # fallback: 用 zbar
                zb = _run_cmd(["zbarimg", str(f)])
                if "[工具未找到]" not in zb:
                    res.output += f"zbarimg: {zb[:500]}\n"
                    res.extract_flag(zb)
                else:
                    res.output += f"zbarimg 不可用\n"

    def _exec_remote_interact(self, res: AttackResult, args: dict):
        res.output = "=== 远程交互 ===\n"
        desc = ""
        for f in self.attachments():
            try:
                desc += f.read_text(errors="replace")
            except Exception:
                pass

        # 从描述/附件提取目标
        hosts = re.findall(r'(?:nc|ncat)\s+(-v\s+)?([0-9.]+)\s+(\d+)', desc)
        if not hosts:
            hosts = re.findall(r'(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):(\d+)', desc)
        if not hosts:
            hosts = re.findall(r'(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\s+(\d+)', desc)

        if hosts:
            host, port = hosts[0][-2], hosts[0][-1]
            res.output += f"目标: {host}:{port}\n"
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(10)
                s.connect((host, int(port)))
                # 收 banner
                banner = b""
                try:
                    while True:
                        chunk = s.recv(4096)
                        if not chunk:
                            break
                        banner += chunk
                        if len(banner) > 8192:
                            break
                except socket.timeout:
                    pass
                res.output += f"Banner:\n{banner.decode(errors='replace')[:2000]}\n"
                res.extract_flag(banner.decode(errors="replace"))

                # 尝试发送常见 payload
                for payload in [b"\n", b"flag\n", b"cat flag\n",
                                b"cat /flag\n", b"ls\n", b"1\n"]:
                    try:
                        s.send(payload)
                        time.sleep(0.5)
                        resp = s.recv(4096)
                        txt = resp.decode(errors="replace")
                        res.output += f"> {payload.decode().strip()}\n{txt[:500]}\n"
                        res.extract_flag(txt)
                    except Exception:
                        break
                s.close()
            except Exception as e:
                res.output += f"连接失败: {e}\n"

    def _exec_esolang(self, res: AttackResult, args: dict):
        res.output = "=== Esolang 执行 ===\n"
        for f in self.attachments():
            name = f.name
            ext = f.suffix.lstrip(".")

            if ext in ESOLANG_RUNNERS:
                code = f.read_text(errors="replace")
                res.output += f"[{name}] 尝试用 {ext} 执行...\n"

                if ext == "bf":
                    out = _run_cmd(["bf", str(f)], timeout=30)
                    if "[工具未找到]" in out:
                        # 用 Python 模拟执行
                        out = self._run_bf_interpreter(code)
                    res.output += f"输出:\n{out[:1000]}\n"
                    res.extract_flag(out)
                elif ext == "py":
                    out = _run_cmd(["python3", str(f)], timeout=30)
                    res.output += f"输出:\n{out[:1000]}\n"
                    res.extract_flag(out)
                else:
                    runner = ESOLANG_RUNNERS.get(ext, ["python3"])
                    out = _run_cmd(runner + [str(f)], timeout=30)
                    res.output += f"输出:\n{out[:1000]}\n"
                    res.extract_flag(out)

    def _run_bf_interpreter(self, code: str, max_steps: int = 100000) -> str:
        """简易 Brainfuck 解释器"""
        tape = [0] * 30000
        ptr = 0
        out = []
        ip = 0
        jump = {}

        # 匹配括号
        stack = []
        for i, c in enumerate(code):
            if c == '[':
                stack.append(i)
            elif c == ']':
                if stack:
                    j = stack.pop()
                    jump[i] = j
                    jump[j] = i

        steps = 0
        while ip < len(code) and steps < max_steps:
            c = code[ip]
            if c == '>':
                ptr = (ptr + 1) % 30000
            elif c == '<':
                ptr = (ptr - 1) % 30000
            elif c == '+':
                tape[ptr] = (tape[ptr] + 1) % 256
            elif c == '-':
                tape[ptr] = (tape[ptr] - 1) % 256
            elif c == '.':
                out.append(chr(tape[ptr]))
            elif c == ',':
                pass  # 无输入
            elif c == '[' and tape[ptr] == 0:
                ip = jump.get(ip, ip + 1)
            elif c == ']' and tape[ptr] != 0:
                ip = jump.get(ip, ip + 1)
            ip += 1
            steps += 1

        return "".join(out)

    def _exec_code_execution(self, res: AttackResult, args: dict):
        res.output = "=== 代码/算法执行 ===\n"
        for f in self.attachments():
            name = f.name
            ext = f.suffix.lstrip(".")

            # 尝试执行
            runners = {
                "py": ["python3"],
                "js": ["node"],
                "rb": ["ruby"],
                "php": ["php"],
                "pl": ["perl"],
                "lua": ["lua"],
                "sh": ["bash"],
                "bash": ["bash"],
            }

            if ext in runners:
                out = _run_cmd(runners[ext] + [str(f)], timeout=30)
                res.output += f"[{name}] 执行结果:\n{out[:1000]}\n"
                res.extract_flag(out)
            elif ext == "":
                # 无后缀，检查 shebang
                try:
                    first = f.read_bytes()[:100]
                    if first.startswith(b"#!"):
                        out = _run_cmd([str(f)], timeout=30)
                        res.output += f"[{name}] 执行结果:\n{out[:1000]}\n"
                        res.extract_flag(out)
                except Exception:
                    pass
            else:
                res.output += f"[{name}] 未知后缀: {ext}\n"

    def _exec_general_analysis(self, res: AttackResult, args: dict):
        res.output = "=== 通用分析 ===\n"
        for f in self.attachments():
            name = f.name
            # strings
            strings = _run_cmd(["strings", "-n", "6", str(f)])
            if "[工具未找到]" not in strings:
                hot = [l for l in strings.splitlines()
                       if any(k in l.lower() for k in
                              ["flag", "ctf", "key{", "secret", "congrat",
                               "correct", "wrong", "password"])]
                if hot:
                    res.output += f"[{name}] 敏感字符串:\n"
                    for l in hot[:20]:
                        res.output += f"  {l}\n"
                    res.extract_flag("\n".join(hot))
            else:
                try:
                    data = f.read_bytes()
                    strings_list = re.findall(rb'[\x20-\x7e]{6,}', data)
                    hot = [s.decode(errors="replace") for s in strings_list
                           if any(k in s.lower() for k in
                                  ["flag", "ctf", "key{", "secret"])]
                    if hot:
                        res.output += f"[{name}] 敏感字符串:\n"
                        for l in hot[:20]:
                            res.output += f"  {l}\n"
                        res.extract_flag("\n".join(hot))
                except Exception:
                    pass

            # file
            out = _run_cmd(["file", str(f)])
            res.output += f"[{name}] {out[:200]}\n"
