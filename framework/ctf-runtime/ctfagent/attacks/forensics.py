"""
attacks/forensics.py — Forensics 方向攻击模块
PCAP 分析 / 隐写检测 / 文件雕刻 / 内存取证 / Office 文档分析
"""

from __future__ import annotations
from pathlib import Path
from typing import Any
import logging
import re
import subprocess as sp
import struct
import zipfile
import io

from .base import BaseAttacker, AttackPlan, AttackResult, FLAG_RE

logger = logging.getLogger("ctfagent.attacks.forensics")


from .external import run_cmd as _run_cmd


# ── 文件类型指纹 ──
FILE_MAGIC: dict[bytes, str] = {
    b"\x89PNG": "PNG 图片",
    b"\xff\xd8\xff": "JPEG 图片",
    b"GIF8": "GIF 图片",
    b"PK\x03\x04": "ZIP 压缩包",
    b"PK\x05\x06": "ZIP EOCD 记录",
    b"\x1f\x8b\x08": "GZIP 压缩",
    b"BZh": "BZIP2 压缩",
    b"\xfd7zXZ": "XZ 压缩",
    b"Rar!\x1a\x07": "RAR 压缩",
    b"\x25PDF": "PDF 文档",
    b"\xd0\xcf\x11\xe0": "OLE2 (Office 文档)",
    b"MZ": "PE (Windows 可执行)",
    b"\x7fELF": "ELF 文件",
    b"RIFF": "RIFF/AVI/WAV",
    b"\x00\x01\x00\x00": "TTF 字体",
    b"BM": "BMP 图片",
    b"I I": "TIFF (LE)",
    b"MM\x00*": "TIFF (BE)",
}


def _check_magic(data: bytes) -> str:
    for magic, name in FILE_MAGIC.items():
        if data.startswith(magic):
            return name
    return "未知"


# ── 隐写检测 ──
def _lsb_extract(data: bytes, channel: int = 0, bit: int = 0) -> str:
    """从图像 LSB 提取隐藏信息"""
    bits = []
    # 跳过文件头 (通常为 54 bytes for BMP, 8 for PNG)
    # 从像素数据开始提取
    offset = 54 if data[:2] == b"BM" else 8
    for i in range(offset, len(data)):
        byte = data[i]
        if channel == 0:  # R/channel 0
            bits.append(str((byte >> bit) & 1))
        elif channel < 3:
            # 对于 24-bit RGB: B=0, G=1, R=2
            pass
        if len(bits) >= 2000:
            break
    # 转换为 ASCII
    chars = []
    for i in range(0, len(bits) - 7, 8):
        val = int("".join(bits[i:i+8]), 2)
        if 32 <= val < 127:
            chars.append(chr(val))
        else:
            if chars:
                break
    return "".join(chars)


def _zip_search(data: bytes) -> list[tuple[str, bytes]]:
    """在数据中搜索嵌入的 ZIP"""
    results = []
    idx = 0
    while True:
        idx = data.find(b"PK\x03\x04", idx)
        if idx == -1:
            break
        try:
            z = zipfile.ZipFile(io.BytesIO(data[idx:]))
            for name in z.namelist():
                try:
                    content = z.read(name)
                    results.append((name, content))
                    if b"flag" in content.lower() or b"ctf" in content.lower():
                        results.append(("FLAG!" + name, content))
                except Exception:
                    pass
            idx += 1
        except Exception:
            idx += 1
        if len(results) > 20:
            break
    return results


class ForensicsAttacker(BaseAttacker):
    category = "Forensics"

    def analyze(self, challenge, recon=None, rag_hits=None):
        plans = []
        # 证据驱动：纳入 recon/附件/RAG，让隐写/内存/流量等特征也能从证据触发。
        desc = self._evidence_text(challenge, recon, rag_hits)
        tags = " ".join(challenge.get("tags", [])).lower()

        # 1. 全局分析
        plans.append(AttackPlan(
            name="global_scan",
            description="全局扫查：文件类型/字符串/嵌入文件",
            priority=1,
        ))

        # 2. PCAP
        if any(f.suffix in (".pcap", ".pcapng", ".cap") for f in self.attachments()):
            plans.append(AttackPlan(
                name="pcap_analysis",
                description="流量包分析",
                priority=2,
            ))

        # 3. 内存取证
        if any(f.suffix in (".dmp", ".raw", ".mem", ".vmem") for f in self.attachments()) or \
           "memory" in desc or "mem" in desc:
            plans.append(AttackPlan(
                name="memory_forensics",
                description="内存取证分析",
                priority=2,
            ))

        # 4. 隐写
        if any(kw in desc or kw in tags for kw in
               ["stego", "steganography", "lsb", "隐写", "隐藏"]):
            plans.append(AttackPlan(
                name="steganalysis",
                description="隐写检测 (LSB/zsteg/steghide)",
                priority=3,
            ))

        # 5. Office 文档
        if any(f.suffix in (".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".rtf")
               for f in self.attachments()) or "ole" in desc:
            plans.append(AttackPlan(
                name="office_analysis",
                description="Office 文档分析（宏/隐藏数据）",
                priority=3,
            ))

        # 6. 磁盘/镜像
        if any(f.suffix in (".img", ".iso", ".dd", ".vhd", ".vmdk", ".qcow2")
               for f in self.attachments()) or "disk" in desc or "image" in desc:
            plans.append(AttackPlan(
                name="disk_analysis",
                description="磁盘/镜像分析",
                priority=4,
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

    def _exec_global_scan(self, res: AttackResult, args: dict):
        res.output = "=== 全局扫查 ===\n"
        for f in self.attachments():
            name = f.name
            size = f.stat().st_size
            data = f.read_bytes()
            magic = _check_magic(data)

            res.output += f"\n[{name}] ({size:,} bytes) {magic}\n"

            # 熵
            if data:
                freq = [0] * 256
                for b in data:
                    freq[b] += 1
                entropy = -sum(
                    (c / len(data)) * __import__("math").log2(c / len(data))
                    for c in freq if c
                )
                res.output += f"  熵值: {entropy:.2f}"
                if entropy > 7.5:
                    res.output += " ⚠️ 高熵(加密/压缩?)"
                res.output += "\n"

            # 找 flag
            for m in FLAG_RE.finditer(data.decode(errors="replace")):
                res.output += f"  ⚡ FLAG: {m.group(0)}\n"
                res.extract_flag(m.group(0))

            # strings 常见线索
            text = data.decode(errors="replace")
            for keyword in ["flag{", "ctf{", "http://", "https://", "@",
                            "password", "secret", "key=", "token="]:
                count = text.lower().count(keyword)
                if count > 0:
                    res.output += f"  关键字 \"{keyword}\": {count} 处\n"

            # ZIP 嵌在文件尾
            appended_size = 0
            pk_idx = data.rfind(b"PK\x03\x04")
            if pk_idx > 0 and pk_idx > len(data) * 0.5:
                appended_size = len(data) - pk_idx
                res.output += f"  ⚠️ 文件尾部发现 ZIP 数据! (偏移 {pk_idx}, 大小 {appended_size})\n"
                try:
                    z = zipfile.ZipFile(io.BytesIO(data[pk_idx:]))
                    for zn in z.namelist():
                        res.output += f"    ZIP 内含: {zn}\n"
                        try:
                            zdata = z.read(zn)
                            res.extract_flag(zdata.decode(errors="replace"))
                        except Exception:
                            pass
                except Exception:
                    pass

    def _exec_pcap_analysis(self, res: AttackResult, args: dict):
        res.output = "=== PCAP 分析 ===\n"
        for f in self.attachments():
            if f.suffix not in (".pcap", ".pcapng", ".cap"):
                continue

            # 协议统计
            tshark = _run_cmd(["tshark", "-r", str(f), "-z", "io,phs", "-q"])
            if "[工具未找到]" not in tshark:
                res.output += f"\n[{f.name}] 协议统计:\n"
                for line in tshark.splitlines():
                    if any(p in line for p in ["HTTP", "DNS", "FTP", "SMTP",
                                                "TCP", "UDP", "TLS", "SSL",
                                                "SMB", "NFS", "ICMP"]):
                        res.output += f"  {line.strip()}\n"

                # HTTP 导出
                http_objects = _run_cmd(
                    ["tshark", "-r", str(f), "-Y", "http.request",
                     "-T", "fields", "-e", "http.request.method",
                     "-e", "http.request.uri", "-e", "http.host"],
                    timeout=60
                )
                if http_objects:
                    res.output += f"\nHTTP 请求:\n"
                    lines = http_objects.splitlines()
                    for l in lines[:30]:
                        res.output += f"  {l}\n"

                # DNS 查询
                dns = _run_cmd(
                    ["tshark", "-r", str(f), "-Y", "dns.qry.name",
                     "-T", "fields", "-e", "dns.qry.name"],
                    timeout=30
                )
                if dns:
                    res.output += f"\nDNS 查询:\n"
                    domains = set(dns.splitlines())
                    for d in sorted(domains)[:20]:
                        res.output += f"  {d}\n"

                # 可疑字符串
                strings = _run_cmd(["strings", str(f)], timeout=30)
                if "[工具未找到]" not in strings:
                    hot = [l for l in strings.splitlines()
                           if any(k in l.lower() for k in
                                  ["flag", "ctf", "secret", "password",
                                   "login", "admin", "key=", "token="])]
                    if hot:
                        res.output += f"\n可疑字符串:\n"
                        for l in hot[:20]:
                            res.output += f"  {l}\n"
                            res.extract_flag(l)
            else:
                # tshark 不可用，用 strings 顶
                strings = _run_cmd(["strings", str(f)], timeout=60)
                res.output += f"strings 输出 (前 50 行):\n"
                for l in strings.splitlines()[:50]:
                    res.output += f"  {l}\n"

    def _exec_steganalysis(self, res: AttackResult, args: dict):
        res.output = "=== 隐写检测 ===\n"
        for f in self.attachments():
            name = f.name
            data = f.read_bytes()

            # zsteg (PNG/BMP)
            zsteg = _run_cmd(["zsteg", str(f)], timeout=30)
            if "[工具未找到]" not in zsteg:
                res.output += f"\n[{name}] zsteg:\n{zsteg[:2000]}\n"
                res.extract_flag(zsteg)

            # steghide (JPEG/MP3/WAV)
            steghide = _run_cmd(
                ["steghide", "extract", "-sf", str(f), "-p", "", "-f"],
                timeout=15
            )
            if "[工具未找到]" not in steghide:
                if "success" in steghide.lower() or "wrote" in steghide.lower():
                    res.output += f"\n[{name}] ⚡ steghide 提取成功(空密码)!\n{steghide}\n"
                else:
                    res.output += f"\n[{name}] steghide: 未提取或无密码\n"
            elif "error" not in steghide.lower():
                pass

            # binwalk
            binwalk = _run_cmd(["binwalk", "-e", str(f)], timeout=60)
            if "[工具未找到]" not in binwalk:
                if "ZIP" in binwalk or "PNG" in binwalk or "JPEG" in binwalk:
                    res.output += f"\n[{name}] binwalk 发现嵌入文件:\n"
                    for line in binwalk.splitlines():
                        if any(k in line for k in
                               ["ZIP", "PNG", "JPEG", "GIF", "ELF", "PDF"]):
                            res.output += f"  {line}\n"

            # LSB 手动提取 (BMP)
            if data[:2] == b"BM":
                hidden = _lsb_extract(data)
                if hidden and len(hidden) > 5:
                    res.output += f"\n[{name}] LSB 提取 (R通道 bit0):\n  {hidden[:200]}\n"
                    res.extract_flag(hidden)

            # 图片末尾附加数据
            if data[:4] == b"\x89PNG":
                # PNG: IEND 之后的数据
                iend = data.rfind(b"IEND")
                if iend > 0 and len(data) > iend + 12:
                    tail = data[iend + 12:]
                    res.output += f"\n[{name}] PNG IEND 后有 {len(tail)} 字节附加数据\n"
                    if b"flag" in tail.lower() or b"ctf" in tail.lower():
                        res.output += f"  内容: {tail[:500]}\n"
                        res.extract_flag(tail.decode(errors="replace"))

    def _exec_memory_forensics(self, res: AttackResult, args: dict):
        res.output = "=== 内存取证分析 ===\n"
        for f in self.attachments():
            if f.suffix not in (".dmp", ".raw", ".mem", ".vmem"):
                try:
                    data = f.read_bytes()
                    if b"Windows" in data[:0x1000] or b"Linux" in data[:0x1000]:
                        pass  # 可能是内存镜像
                    else:
                        continue
                except Exception:
                    continue

            volatility = _run_cmd(["volatility", "-f", str(f), "imageinfo"],
                                  timeout=60)
            if "[工具未找到]" not in volatility:
                res.output += f"\n[{f.name}]\n"
                res.output += f"Volatility imageinfo:\n{volatility[:1000]}\n"
                profile = ""
                for m in re.finditer(r"Suggested Profile\(s\)\s*:\s*(.+?)(?:\n|$)",
                                     volatility):
                    profile = m.group(1).split(",")[0].strip()
                    break

                if profile:
                    # pslist
                    ps = _run_cmd(["volatility", "-f", str(f),
                                  f"--profile={profile}", "pslist"],
                                  timeout=60)
                    res.output += f"\n进程列表:\n{ps[:1000]}\n"

                    # cmdscan
                    cmd = _run_cmd(["volatility", "-f", str(f),
                                   f"--profile={profile}", "cmdscan"],
                                   timeout=60)
                    if "not find" not in cmd.lower():
                        res.output += f"\n命令历史:\n{cmd[:1000]}\n"

                    # notepad/记事本
                    np = _run_cmd(["volatility", "-f", str(f),
                                  f"--profile={profile}", "notepad"],
                                  timeout=60)
                    if "not find" not in np.lower():
                        res.output += f"\n记事本:\n{np[:500]}\n"

                    # 查找 flag
                    yara = _run_cmd(["volatility", "-f", str(f),
                                    f"--profile={profile}",
                                    "yascan", "-Y", "flag{"],
                                    timeout=120)
                    if "not find" not in yara.lower() and yara:
                        res.output += f"\nFLAG 扫描:\n{yara[:1000]}\n"
                        res.extract_flag(yara)
            else:
                res.output += f"\n[{f.name}] Volatility 未安装，使用 strings:\n"
                strings = _run_cmd(["strings", str(f)], timeout=60)
                hot = [l for l in strings.splitlines()
                       if any(k in l.lower() for k in
                              ["flag", "ctf", "password", "secret"])]
                for l in hot[:20]:
                    res.output += f"  {l}\n"

    def _exec_office_analysis(self, res: AttackResult, args: dict):
        res.output = "=== Office 文档分析 ===\n"
        for f in self.attachments():
            name = f.name
            data = f.read_bytes()

            if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
                res.output += f"\n[{name}] OLE2 文档\n"
                # olevba
                olevba = _run_cmd(["olevba", str(f)], timeout=30)
                if "[工具未找到]" not in olevba:
                    if "VBA MACRO" in olevba:
                        res.output += "  ⚡ 包含宏!\n"
                        res.output += f"{olevba[:2000]}\n"
                        res.extract_flag(olevba)
                    else:
                        res.output += "  无宏\n"
                else:
                    res.output += "  olevba 未安装，检查 strings:\n"
                    strings = _run_cmd(["strings", str(f)])
                    hot = [l for l in strings.splitlines()
                           if any(k in l.lower() for k in
                                  ["flag", "ctf", "password", "secret",
                                   "auto_", "macro", "sub ", "function "])]
                    for l in hot[:20]:
                        res.output += f"  {l}\n"

            elif data[:2] == b"PK":
                res.output += f"\n[{name}] OOXML 文档\n"
                try:
                    z = zipfile.ZipFile(io.BytesIO(data))
                    # 找隐藏内容
                    for zn in z.namelist():
                        if any(k in zn.lower() for k in
                               ["flag", "secret", "hidden", "custom"]):
                            content = z.read(zn)
                            res.output += f"  {zn}: {content[:500]}\n"
                            res.extract_flag(content.decode(errors="replace"))

                    # OLEDN
                    if "customXml/item1.xml" in z.namelist():
                        custom = z.read("customXml/item1.xml")
                        res.output += f"  自定义 XML:\n{custom[:500]}\n"
                except Exception as e:
                    res.output += f"  ZIP 读取错误: {e}\n"

    def _exec_disk_analysis(self, res: AttackResult, args: dict):
        res.output = "=== 磁盘/镜像分析 ===\n"
        for f in self.attachments():
            # strings
            strings = _run_cmd(["strings", str(f)], timeout=60)
            if "[工具未找到]" not in strings and strings:
                hot = [l for l in strings.splitlines()
                       if any(k in l.lower() for k in
                              ["flag", "ctf", "password", "secret",
                               "ssh-", "BEGIN RSA", "PRIVATE KEY"])]
                for l in hot[:30]:
                    res.output += f"  {l}\n"
                    res.extract_flag(l)

            # binwalk
            binwalk = _run_cmd(["binwalk", str(f)], timeout=60)
            if "[工具未找到]" not in binwalk and binwalk:
                res.output += f"\nbinwalk 扫描:\n{binwalk[:1000]}\n"
