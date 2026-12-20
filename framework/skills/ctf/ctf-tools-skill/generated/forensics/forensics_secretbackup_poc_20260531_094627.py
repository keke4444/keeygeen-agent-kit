# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_SecretBackup
# Source: poc_20260531_094627.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:18:04+08:00
# Digest: 4e01b5e2e799

import subprocess, os, re, json, sys
from pathlib import Path
img = Path('dumps/inner_extracted/202501_secret_recrc.png')
out = Path('dumps/png_analysis_summary.txt')
out.parent.mkdir(exist_ok=True)

def run(cmd):
    try:
        p = subprocess.run(cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)
        return p.stdout
    except Exception as e:
        return f'ERR {e}\n'

parts=[]
parts.append('== basic ==\n')
parts.append(run(f"ls -l {img!s}; file {img!s}"))
try:
    from PIL import Image
    im=Image.open(img)
    parts.append(f"PIL size={im.size} mode={im.mode} info={im.info}\n")
except Exception as e:
    parts.append(f'PIL ERR {e}\n')
parts.append('== pngcheck ==\n'+run(f"pngcheck -v {img!s} 2>&1 | head -50"))
parts.append('== exif ==\n'+run(f"exiftool {img!s} 2>/dev/null | head -80"))
parts.append('== strings suspicious ==\n'+run(f"strings -a -n 4 {img!s} | grep -aiE 'flag\\{{|ctf\\{{|aliyun|secret|pass|key|finance|backup|2025|base|zip|png|\\{{' | head -80"))
parts.append('== binwalk ==\n'+run(f"binwalk {img!s} 2>/dev/null | head -80"))
parts.append('== zsteg ==\n'+run(f"zsteg -a {img!s} 2>/dev/null | grep -aiE 'flag\\{{|ctf\\{{|text|ascii|utf|file|\\{{' | head -120"))
out.write_text(''.join(parts), errors='ignore')
print(out.read_text(errors='ignore')[:12000])