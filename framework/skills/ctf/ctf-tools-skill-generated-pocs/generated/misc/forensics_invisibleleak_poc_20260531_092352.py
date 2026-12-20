# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: poc_20260531_092352.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:07:45+08:00
# Digest: f0aa3ae996fd

import re, pathlib, binascii, base64
CIPHER_HEX='c76a46ef52b009aafebc2553a0939c4e95de0b1dd6509f00f81a74638093cb6698d44a758359'
keys=[('qr_ascii',b'a1b2c3d4e5f60718'),('qr_hex',bytes.fromhex('a1b2c3d4e5f60718')),('doc',bytes.fromhex('c9d0e1f2a3b4c5d6')),('qr+doc',b'a1b2c3d4e5f60718'+bytes.fromhex('c9d0e1f2a3b4c5d6')),('doc+qr',bytes.fromhex('c9d0e1f2a3b4c5d6')+b'a1b2c3d4e5f60718')]
ROT=list(range(8))
flag_re=re.compile(rb'(?i)(flag|ctf|aliyunctf|alictf)\{[^}\r\n]{1,200}\}')

def rotl(x,s): s%=8; return ((x<<s)|(x>>(8-s)))&255
def rotr(x,s): s%=8; return ((x>>s)|((x<<(8-s))&255))&255
def fwd(d,k): return bytes((rotl(b,ROT[i%8])^k[i%len(k)]) for i,b in enumerate(d))
def inv(d,k): return bytes(rotr((b^k[i%len(k)]),ROT[i%8]) for i,b in enumerate(d))
def score(b): return sum(1 for c in b if c in b'\r\n\t' or 32<=c<127)/len(b)
def show(lbl,b):
 print(lbl,'len',len(b),'score',score(b),'hex',b[:80].hex())
 print(b[:300].decode('utf-8','replace'))
 for m in flag_re.finditer(b): print('FLAG',m.group(0).decode())

data_options=[('cipher_hex',bytes.fromhex(CIPHER_HEX)),('cipher_ascii',CIPHER_HEX.encode())]
# also try b85 decodes if applicable
for name,d in list(data_options):
 for decoder in [('b64',base64.b64decode),('b85',base64.b85decode),('a85',base64.a85decode)]:
  try:
   out=decoder[1](d)
   data_options.append((name+'_'+decoder[0],out))
  except Exception: pass
seen=set()
for dname,d in data_options:
 if (dname,d) in seen: continue
 seen.add((dname,d))
 print('\nDATA',dname,len(d),d[:20].hex())
 for kname,k in keys:
  for mode,func in [('inv',inv),('fwd',fwd)]:
   try: out=func(d,k)
   except Exception as e: continue
   if score(out)>0.55 or flag_re.search(out) or b'flag' in out.lower() or b'ctf' in out.lower():
    show(f'{mode} key={kname}',out)
