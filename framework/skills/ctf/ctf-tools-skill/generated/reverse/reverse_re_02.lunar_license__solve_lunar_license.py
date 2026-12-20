# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: reverse_Re_02.Lunar_License_许可证算法逆向
# Source: solve_lunar_license.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 包含可拆分复用的函数
# Curated at: 2026-05-29T15:57:42+08:00
# Digest: 4fb00db8febb

#!/usr/bin/env python3
# Reconstructs Lunar License from rodata constants.
def rol8(x,n): return ((x << n) | (x >> (8-n))) & 0xff
def ror8(x,n): return ((x >> n) | (x << (8-n))) & 0xff
def rol32(x,n): return ((x << n) | (x >> (32-n))) & 0xffffffff
target=bytes.fromhex("b4686ebdebfd0dc7b786ac6d3a2e688d")
r12=0x4c554e52; r8=0x27; r9=0; lic=[]
for i,t in enumerate(target):
    key=(r12 >> ((i&3)*8)) & 0xff
    temp=(t ^ (r9&0xff) ^ 0x5c) & 0xff
    x=key ^ ror8((temp-(r8&0xff)) & 0xff, i%5+1)
    lic.append(x)
    r12=(rol32((t ^ r12 ^ 0xa5a5a5a5) & 0xffffffff, 7)+0x13371337) & 0xffffffff
    r8=(r8+0x13) & 0xffffffff; r9=(r9+7) & 0xffffffff
lic=bytes(lic)
enc=bytes.fromhex("96e87f67b588b170add8311b07cad4b9ffb807339b6c57974ddd5b716786f67a3c59")
ec=0x42; flag=bytearray()
for i,b in enumerate(enc):
    flag.append((b ^ (ec&0xff) ^ lic[i&0xf]) & 0xff); ec=(ec+0x0d)&0xffffffff
print(lic.hex())
print(flag.decode())
