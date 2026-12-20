# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: reverse_Re_02.Lunar_License_许可证算法逆向
# Source: poc_20260523_111442.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 包含可拆分复用的函数
# Curated at: 2026-05-29T15:57:42+08:00
# Digest: 0beb899dba92

from pathlib import Path

def rol8(x,n):
    n &= 7
    return ((x << n) | (x >> (8-n))) & 0xff

def ror8(x,n):
    n &= 7
    return ((x >> n) | (x << (8-n))) & 0xff

def rol32(x,n):
    return ((x << n) | (x >> (32-n))) & 0xffffffff

target = bytes.fromhex('b4686ebdebfd0dc7b786ac6d3a2e688d')
r12 = 0x4c554e52
r8 = 0x27
r9 = 0
lic = []
for i,t in enumerate(target):
    key = (r12 >> ((i & 3)*8)) & 0xff
    rot = i % 5 + 1
    temp = (t ^ (r9 & 0xff) ^ 0x5c) & 0xff
    y = (temp - (r8 & 0xff)) & 0xff
    x = key ^ ror8(y, rot)
    # verify
    al = (rol8(key ^ x, rot) + (r8 & 0xff)) & 0xff
    al = (al ^ (r9 & 0xff) ^ 0x5c) & 0xff
    assert al == t, (i, al, t)
    lic.append(x)
    eax = t
    eax = (eax ^ r12 ^ 0xa5a5a5a5) & 0xffffffff
    eax = rol32(eax, 7)
    r12 = (eax + 0x13371337) & 0xffffffff
    r8 = (r8 + 0x13) & 0xffffffff
    r9 = (r9 + 0x07) & 0xffffffff
lic = bytes(lic)
enc_flag = bytes.fromhex('96e87f67b588b170add8311b07cad4b9ffb807339b6c57974ddd5b716786f67a3c59')
out = bytearray()
ec = 0x42
for i,b in enumerate(enc_flag):
    out.append((b ^ (ec & 0xff) ^ lic[i & 0xf]) & 0xff)
    ec = (ec + 0x0d) & 0xffffffff
print('license_bytes =', lic)
print('license_hex =', lic.hex())
print('flag =', out.decode('latin1'))
Path('solve_lunar_license.py').write_text('''#!/usr/bin/env python3\n# Reconstructs Lunar License from rodata constants.\ndef rol8(x,n): return ((x << n) | (x >> (8-n))) & 0xff\ndef ror8(x,n): return ((x >> n) | (x << (8-n))) & 0xff\ndef rol32(x,n): return ((x << n) | (x >> (32-n))) & 0xffffffff\ntarget=bytes.fromhex("b4686ebdebfd0dc7b786ac6d3a2e688d")\nr12=0x4c554e52; r8=0x27; r9=0; lic=[]\nfor i,t in enumerate(target):\n    key=(r12 >> ((i&3)*8)) & 0xff\n    temp=(t ^ (r9&0xff) ^ 0x5c) & 0xff\n    x=key ^ ror8((temp-(r8&0xff)) & 0xff, i%5+1)\n    lic.append(x)\n    r12=(rol32((t ^ r12 ^ 0xa5a5a5a5) & 0xffffffff, 7)+0x13371337) & 0xffffffff\n    r8=(r8+0x13) & 0xffffffff; r9=(r9+7) & 0xffffffff\nlic=bytes(lic)\nenc=bytes.fromhex("96e87f67b588b170add8311b07cad4b9ffb807339b6c57974ddd5b716786f67a3c59")\nec=0x42; flag=bytearray()\nfor i,b in enumerate(enc):\n    flag.append((b ^ (ec&0xff) ^ lic[i&0xf]) & 0xff); ec=(ec+0x0d)&0xffffffff\nprint(lic.hex())\nprint(flag.decode())\n''')