# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: analyze_payload_png.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T16:07:45+08:00
# Digest: 35ca59135770

#!/usr/bin/env python3
from pathlib import Path
import struct, zlib, binascii, re, os
p = Path("extracted_payload_inv7.png")
print("cwd", os.getcwd())
print("exists", p.exists(), "size", p.stat().st_size if p.exists() else None)
b = p.read_bytes()
print("sig", b[:16].hex())
o = 8
chunks = []
while o + 8 <= len(b):
    L = struct.unpack(">I", b[o:o+4])[0]
    typ = b[o+4:o+8].decode("latin1")
    data = b[o+8:o+8+L]
    crc = b[o+8+L:o+12+L]
    crc_val = struct.unpack(">I", crc)[0] if len(crc) == 4 else -1
    ok = (binascii.crc32(b[o+4:o+8+L]) & 0xffffffff) == crc_val
    chunks.append((o, typ, L, ok, data[:32]))
    o += 12 + L
    if typ == "IEND":
        break
print("chunks:")
for off, t, L, ok, head in chunks:
    print(off, t, L, ok, head.hex())
print("trailing", len(b) - o, b[o:o+64].hex())
idat = b"".join(b[off+8:off+8+L] for off, t, L, ok, head in chunks if t == "IDAT")
print("idat_len", len(idat))
try:
    raw = zlib.decompress(idat)
    print("raw_len", len(raw), "raw_head", raw[:64].hex())
    m = re.search(rb"(?i)(flag|ctf|aliyunctf|alictf)\{[^}\r\n]{1,200}\}", raw)
    print("flag_raw", m.group(0).decode(errors="ignore") if m else None)
except Exception as e:
    print("zlib_err", repr(e))
for m in re.finditer(rb"[ -~]{4,}", b):
    print("str", m.start(), m.group()[:120])
m = re.search(rb"(?i)(flag|ctf|aliyunctf|alictf)\{[^}\r\n]{1,200}\}", b)
print("flag_file", m.group(0).decode(errors="ignore") if m else None)
