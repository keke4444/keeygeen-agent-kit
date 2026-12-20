# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_102124.py
# Language: python
# Score: 10
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 57714e7c7c75

from pathlib import Path
import hashlib, re, zlib, gzip, bz2, lzma, struct, itertools, base64, random
from Crypto.Cipher import ChaCha20, Salsa20, ARC4
try:
    from Crypto.Cipher import XChaCha20
except Exception:
    XChaCha20=None

data=Path('extracted/moonlight_radio/telemetry.dat').read_bytes()
header=data[:16]; body=data[16:]
pw=b'lunar-1701'; site=b'www.pwnstars.online'; base=b'ZeroG::'+pw+b'::'+site
mats=[('base',base),('pw',pw),('sha256base',hashlib.sha256(base).digest()),('sha256hex',hashlib.sha256(base).hexdigest().encode()),('sha256pw',hashlib.sha256(pw).digest()),('sha512base',hashlib.sha512(base).digest())]
keys=[]
for label,mat in mats:
    for spec,k in [('raw',mat),('sha256',hashlib.sha256(mat).digest()),('md5',hashlib.md5(mat).digest()),('hexfirst32',hashlib.sha256(mat).hexdigest().encode()[:32]),('hexlast32',hashlib.sha256(mat).hexdigest().encode()[32:])]:
        for l in [16,24,32,64]:
            if len(k)>=l: keys.append((f'{label}:{spec}:{l}',k[:l]))
seen=set(); keys=[x for x in keys if not (x[1] in seen or seen.add(x[1]))]
print('keys',len(keys))
needles=[b'flag{',b'FLAG{',b'Pwn',b'CTF{',b'\xff\xd8\xff',b'\x89PNG',b'PK\x03\x04',b'{"',b'\x78\x9c',b'\x1f\x8b']
flagre=re.compile(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars|aliyunctf|alictf)\{[^}]+\}')
def printable(b): return sum(1 for x in b[:300] if x in b'\r\n\t' or 32<=x<127)/max(1,min(len(b),300))
def check(label,pt):
    hits=[n for n in needles if n in pt[:50] or n.lower() in pt.lower()]
    de=[]
    for nm,func in [('zlib',zlib.decompress),('gzip',gzip.decompress),('bz2',bz2.decompress),('lzma',lzma.decompress)]:
        try: de.append((nm,func(pt)))
        except Exception: pass
    m=flagre.search(pt)
    if m or hits or de or printable(pt)>0.85:
        print('\nHIT',label,'len',len(pt),'pr',printable(pt),'hits',hits,'head',pt[:32].hex(),repr(pt[:120]))
        if m: print('FLAG',m.group(0).decode(errors='ignore'))
        for nm,out in de:
            print('DECOMP',nm,'len',len(out),repr(out[:200]));
            m2=flagre.search(out)
            if m2: print('FLAG_DECOMP',m2.group(0).decode(errors='ignore'))
# Candidate ciphertext chunks: after headers, after nonce, before/after tag
chunks=[]
for off in range(0,65): chunks.append((f'data{off}',data[off:]))
for off in range(0,65): chunks.append((f'body{off}',body[off:]))
# RC4 no nonce and nonce prepended to key
for kl,k in keys:
    for cl,ct in chunks:
        if len(ct)<20: continue
        try: check(f'ARC4 {kl} {cl}', ARC4.new(k).decrypt(ct))
        except Exception: pass
        for nlen in [4,8,12,16,24]:
            if len(ct)>nlen:
                nonce=ct[:nlen]; c=ct[nlen:]
                try: check(f'ARC4 key+nonce {kl} {cl} n={nlen}', ARC4.new(k+nonce).decrypt(c))
                except Exception: pass
                try: check(f'ARC4 nonce+key {kl} {cl} n={nlen}', ARC4.new(nonce+k).decrypt(c))
                except Exception: pass
# Salsa20 / ChaCha20 with nonce prefix/suffix and key lengths
for kl,k in keys:
    for cl,blob in chunks:
        if len(blob)<20: continue
        for nlen in [8,12,24]:
            if len(blob)<=nlen: continue
            for pos in ['prefix','suffix']:
                nonce=blob[:nlen] if pos=='prefix' else blob[-nlen:]
                ct=blob[nlen:] if pos=='prefix' else blob[:-nlen]
                if len(k)==32 and nlen in [8,12,24]:
                    # PyCryptodome ChaCha20 accepts 8/12/24
                    try: check(f'ChaCha20 {kl} {cl} {pos} n={nlen}', ChaCha20.new(key=k,nonce=nonce).decrypt(ct))
                    except Exception: pass
                if len(k)==32 and nlen==8:
                    try: check(f'Salsa20 {kl} {cl} {pos}', Salsa20.new(key=k,nonce=nonce).decrypt(ct))
                    except Exception: pass
print('done')