# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_102419.py
# Language: python
# Score: 9
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 5c36768bbb0e

from pathlib import Path
import hashlib, re, zlib, gzip, bz2, lzma, struct
from Crypto.Cipher import AES

data=Path('extracted/moonlight_radio/telemetry.dat').read_bytes()
key=hashlib.sha256(b'ZeroG::lunar-1701::www.pwnstars.online').digest()
flagre=re.compile(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars|aliyunctf|alictf)\{[^}]+\}')
needles=[b'flag{',b'Pwn',b'CTF{',b'{',b'\xff\xd8\xff',b'\x89PNG',b'PK\x03\x04',b'\x78\x9c',b'\x1f\x8b',b'{"',b'ZeroG']

def pr(x): return sum(1 for b in x[:300] if b in b'\r\n\t' or 32<=b<127)/max(1,min(len(x),300))
def check(label,pt):
    m=flagre.search(pt)
    hits=[n for n in needles if n in pt[:80] or n.lower() in pt.lower()]
    de=[]
    for nm,func in [('zlib',zlib.decompress),('gzip',gzip.decompress),('bz2',bz2.decompress),('lzma',lzma.decompress)]:
        try: de.append((nm,func(pt)))
        except Exception: pass
    if m or de or (hits and (pr(pt)>0.25 or any(h not in [b'{'] for h in hits))) or pr(pt)>0.88:
        print('\nHIT',label,'len',len(pt),'pr',pr(pt),'hits',hits,'head',pt[:32].hex(),repr(pt[:200]))
        if m: print('FLAG',m.group(0).decode(errors='ignore'))
        for nm,out in de:
            print('DECOMP',nm,'len',len(out),repr(out[:400]))
            m2=flagre.search(out)
            if m2: print('FLAG_DECOMP',m2.group(0).decode(errors='ignore'))
# robust AES-CTR variants: nonce prefix length + counter size/endian + initial values, optional tag cuts
for start in range(0,65):
  for endcut in list(range(0,65))+[128,256]:
    blob=data[start:len(data)-endcut if endcut else len(data)]
    if len(blob)<16: continue
    for nlen in range(0,17):
      if len(blob)<=nlen: continue
      nonce=blob[:nlen]; ct=blob[nlen:]
      for ctr_len in range(1,17-nlen+1):
        # require full block = nonce + counter + optional zero fill? PyCrypto CTR supports nonce+counter = 16, so ctr_len=16-nlen
        if nlen+ctr_len!=16: continue
        for endian in ['big','little']:
          for initial in [0,1,int.from_bytes(blob[:min(16,len(blob))].ljust(16,b'\0'),'big'),int.from_bytes(blob[:min(16,len(blob))].ljust(16,b'\0'),'little')]:
            try:
              c=AES.new(key,AES.MODE_CTR,nonce=nonce,initial_value=initial)
              check(f'CTR start={start} endcut={endcut} n={nlen} init={initial} {endian}', c.decrypt(ct))
            except Exception:
              pass
    # manual full 16-byte counter block as IV incremented be/le, ct after IV prefix
    for ivlen in [8,12,16,24,32,45]:
      if len(blob)<=ivlen: continue
      iv=blob[:ivlen]; ct=blob[ivlen:]
      for take in [8,12,16]:
        if len(iv)<take: continue
        base=iv[:take]
        for endian in ['big','little']:
          for initial in [0,1,int.from_bytes(iv[:min(take,8)],endian)]:
            stream=b''; ctr=initial
            while len(stream)<len(ct):
              if take==16:
                block=(int.from_bytes(base,endian)+ctr).to_bytes(16,endian)
              else:
                block=(base + ctr.to_bytes(16-take,endian))[:16]
              stream+=AES.new(key,AES.MODE_ECB).encrypt(block)
              ctr+=1
            check(f'manualCTR start={start} endcut={endcut} ivlen={ivlen} take={take} init={initial} {endian}', bytes(a^b for a,b in zip(ct,stream)))
print('done')