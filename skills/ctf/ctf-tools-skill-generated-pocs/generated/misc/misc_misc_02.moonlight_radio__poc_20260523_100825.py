# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_100825.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 9a14f5d494e9

from pathlib import Path
import hashlib, re, zlib, gzip, bz2, lzma, string, math
from Crypto.Cipher import AES, ChaCha20, ChaCha20_Poly1305
from Crypto.Util.Padding import unpad

data=Path('extracted/moonlight_radio/telemetry.dat').read_bytes()
password=b'<REDACTED>'
base=b'ZeroG::'+password+b'::www.pwnstars.online'
keys=[]
d=hashlib.sha256(base).digest(); h=hashlib.sha256(base).hexdigest().encode()
for label,k in [('digest32',d),('hex64',h),('hex32first',h[:32]),('hex32last',h[32:]),('pwdsha',hashlib.sha256(password).digest()),('moonsha',hashlib.sha256(b'moonlight'+password).digest()),('basehex32',hashlib.sha256(base).hexdigest()[:32].encode())]:
    if len(k) in (16,24,32): keys.append((label,k))
print('base',base,'digest',d.hex(),'data len',len(data))
needles=[b'flag{',b'FLAG{',b'Pwnsatrs{',b'Pwnstars{',b'ZeroG',b'CTF{',b'PK\x03\x04',b'\x89PNG',b'\xff\xd8\xff',b'RIFF',b'{']

def printable_ratio(b):
    return sum(1 for x in b if x in b'\r\n\t' or 32<=x<127)/max(1,len(b))

def check(label,pt):
    # try unpad copy too
    pts=[pt]
    try: pts.append(unpad(pt,16))
    except Exception: pass
    for p in pts:
        hit=[n for n in needles[:-1] if n.lower() in p.lower()]
        pr=printable_ratio(p[:200])
        if hit or pr>0.85:
            print('\nHIT',label,'len',len(p),'print',pr,'hit',hit,'hex',p[:32].hex())
            print(repr(p[:500]))
            m=re.search(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars)\{[^}]+\}',p)
            if m: print('FLAG',m.group(0).decode(errors='ignore'))
            for nm,func in [('zlib',zlib.decompress),('gzip',gzip.decompress),('bz2',bz2.decompress),('lzma',lzma.decompress)]:
                try:
                    out=func(p); print('DECOMP',nm,repr(out[:300]));
                    m=re.search(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars)\{[^}]+\}',out)
                    if m: print('FLAG_DECOMP',m.group(0).decode(errors='ignore'))
                except Exception: pass

for kl,k in keys:
    print('testing key',kl,len(k),k.hex() if isinstance(k,bytes) else k)
    for off in range(0,33):
        blob=data[off:]
        # ECB full if mult
        if len(blob)%16==0:
            try: check(f'{kl} AES-ECB off={off}', AES.new(k,AES.MODE_ECB).decrypt(blob))
            except Exception: pass
        # IV prefix modes if ct mult or stream
        for ivlen in [8,12,16]:
            if len(blob)<=ivlen: continue
            iv=blob[:ivlen]; ct=blob[ivlen:]
            if ivlen==16:
                if len(ct)%16==0:
                    try: check(f'{kl} AES-CBC off={off} ivprefix', AES.new(k,AES.MODE_CBC,iv).decrypt(ct))
                    except Exception: pass
                for mode_name,mode in [('CFB8',AES.MODE_CFB),('CFB128',AES.MODE_CFB),('OFB',AES.MODE_OFB)]:
                    try:
                        if mode_name=='CFB8': c=AES.new(k,mode,iv=iv,segment_size=8)
                        elif mode_name=='CFB128': c=AES.new(k,mode,iv=iv,segment_size=128)
                        else: c=AES.new(k,mode,iv=iv)
                        check(f'{kl} AES-{mode_name} off={off}', c.decrypt(ct))
                    except Exception: pass
            # CTR with nonce prefix
            for nlen in range(0,16):
                if len(blob)>nlen:
                    try: check(f'{kl} AES-CTR off={off} n={nlen}', AES.new(k,AES.MODE_CTR,nonce=blob[:nlen]).decrypt(blob[nlen:]))
                    except Exception: pass
        # CBC with IV from after 8/16 header but maybe last 16 bytes etc
        if len(blob)>32:
            for ivpos in [0,8,16]:
                iv=blob[ivpos:ivpos+16]
                ct=blob[ivpos+16:]
                if len(iv)==16 and len(ct)%16==0:
                    try: check(f'{kl} AES-CBC off={off} ivpos={ivpos}', AES.new(k,AES.MODE_CBC,iv).decrypt(ct))
                    except Exception: pass
