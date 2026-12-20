# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: poc_20260531_092422.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:07:45+08:00
# Digest: 87d55bfd0441

import re, base64, itertools
C=bytes.fromhex('c76a46ef52b009aafebc2553a0939c4e95de0b1dd6509f00f81a74638093cb6698d44a758359')
qrh=bytes.fromhex('a1b2c3d4e5f60718')
qra=b'a1b2c3d4e5f60718'
doc=bytes.fromhex('c9d0e1f2a3b4c5d6')
keys=[]
def add(n,k):
 if k and k not in [x[1] for x in keys]: keys.append((n,k))
add('qrh',qrh); add('qra',qra); add('doc',doc); add('qrh_xor_doc', bytes(a^b for a,b in zip(qrh,doc))); add('qra+doc', qra+doc); add('doc+qra', doc+qra); add('qrh+doc', qrh+doc); add('doc+qrh', doc+qrh); add('cipher_first8', C[:8]); add('cipher_last8', C[-8:])
ROT=list(range(8))
def rotl(x,s): s%=8; return ((x<<s)|(x>>(8-s)))&255
def rotr(x,s): s%=8; return ((x>>s)|((x<<(8-s))&255))&255
def fwd(d,k): return bytes((rotl(b,ROT[i%8])^k[i%len(k)]) for i,b in enumerate(d))
def inv(d,k): return bytes(rotr((b^k[i%len(k)]),ROT[i%8]) for i,b in enumerate(d))
def score(b):
 if not b: return 0
 good=sum(1 for c in b if c in b'\r\n\t' or 32<=c<127)
 bonus=20 if b.lower().startswith(b'flag{') else 0
 return (good+bonus)/len(b)
flag_re=re.compile(rb'(?i)(flag|ctf|aliyunctf|alictf)\{[^}\r\n]{1,200}\}')
def show(label,b):
 print('\n',label,'len',len(b),'score',score(b),'hex',b.hex())
 print(b.decode('utf-8','replace'))
 m=flag_re.search(b)
 if m: print('FLAGMATCH',m.group(0).decode('utf-8','replace'))
# single key repeated 1..16
cands=[]
for kn,k in keys:
 for mode,func in [('inv',inv),('fwd',fwd)]:
  d=C
  for n in range(1,17):
   d=func(d,k)
   sc=score(d)
   if sc>0.75 or b'flag' in d.lower() or flag_re.search(d):
    cands.append((sc,f'{mode}^{n} {kn}',d))
# two-stage keys with 7/1/2 rounds
for (k1n,k1),(k2n,k2) in itertools.product(keys,keys):
 for seq in [ [('inv',7,k1n,k1),('inv',1,k2n,k2)], [('inv',1,k1n,k1),('inv',7,k2n,k2)], [('inv',7,k1n,k1),('fwd',1,k2n,k2)], [('fwd',1,k1n,k1),('inv',7,k2n,k2)] ]:
  d=C; label=[]
  for mode,n,kn,k in seq:
   for _ in range(n): d=(inv if mode=='inv' else fwd)(d,k)
   label.append(f'{mode}^{n} {kn}')
  sc=score(d)
  if sc>0.75 or b'flag' in d.lower() or flag_re.search(d): cands.append((sc,'; '.join(label),d))
# try trim? maybe C has nonce? decrypt suffix/prefix chunks
for off in range(0,9):
 for endtrim in range(0,9):
  d0=C[off:len(C)-endtrim if endtrim else len(C)]
  if len(d0)<10: continue
  for kn,k in keys[:4]:
   d=d0
   for n in range(1,9):
    d=inv(d,k)
    if b'flag' in d.lower() or flag_re.search(d) or score(d)>0.85:
     cands.append((score(d),f'trim {off},{endtrim} inv^{n} {kn}',d))
for sc,label,d in sorted(cands, key=lambda x:x[0], reverse=True)[:80]:
 show(label,d)
