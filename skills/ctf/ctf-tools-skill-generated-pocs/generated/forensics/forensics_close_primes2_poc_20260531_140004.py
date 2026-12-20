# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_close_primes2
# Source: poc_20260531_140004.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T15:09:46+08:00
# Digest: 48da51fafb49

import base64, struct, pathlib, math
p=pathlib.Path('task/task/pubkey.pem')
data=p.read_text().strip()
print(data)
parts=data.split()
blob=base64.b64decode(parts[1])
o=0
def getstr():
    global o
    l=struct.unpack('>I', blob[o:o+4])[0]; o+=4
    s=blob[o:o+l]; o+=l
    return s
keytype=getstr()
e=int.from_bytes(getstr(),'big')
n=int.from_bytes(getstr(),'big')
print('keytype', keytype)
print('e', e)
print('n_bits', n.bit_length())
print('n_bytes', (n.bit_length()+7)//8)
print('encrypted_size', pathlib.Path('task/task/encrypted.bin').stat().st_size)
print('blocks', pathlib.Path('task/task/encrypted.bin').stat().st_size/((n.bit_length()+7)//8))
print('n_prefix_hex', hex(n)[:80])