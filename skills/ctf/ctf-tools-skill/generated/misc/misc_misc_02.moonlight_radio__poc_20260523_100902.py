# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_100902.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: f2b1bae5da10

from pathlib import Path
import hashlib, hmac, re, zlib, gzip, bz2, lzma, struct, itertools, base64

data=Path('extracted/moonlight_radio/telemetry.dat').read_bytes()
header=data[:16]; body=data[16:]
password=b'<REDACTED>'
base=b'ZeroG::'+password+b'::www.pwnstars.online'
key=hashlib.sha256(base).digest()
print('header',header,'bodylen',len(body),'key',key.hex())
needles=[b'flag{',b'FLAG{',b'Pwnsatrs{',b'Pwnstars{',b'ZeroG',b'CTF{',b'{',b'PK\x03\x04',b'\x89PNG',b'\xff\xd8\xff',b'RIFF',b'ZLIB']

def pr(b): return sum(1 for x in b[:300] if x in b'\r\n\t' or 32<=x<127)/max(1,min(len(b),300))
def test(label,pt):
    hit=[n for n in needles if n.lower() in pt.lower()]
    if hit or pr(pt)>0.75:
        print('\nHIT',label,'len',len(pt),'pr',pr(pt),'hit',hit,'hex',pt[:24].hex())
        print(repr(pt[:500]))
        m=re.search(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars)\{[^}]+\}',pt)
        if m: print('FLAG',m.group(0).decode(errors='ignore'))
        for name,func in [('zlib',zlib.decompress),('gzip',gzip.decompress),('bz2',bz2.decompress),('lzma',lzma.decompress)]:
            try:
                out=func(pt); print('DECOMP',name,repr(out[:300]));
                m=re.search(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars)\{[^}]+\}',out)
                if m: print('FLAG_DECOMP',m.group(0).decode(errors='ignore'))
            except Exception: pass

def xor_with_stream(ct, stream): return bytes(c^stream[i] for i,c in enumerate(ct))
def expand_blocks(seed_func, n):
    out=b''; i=0
    while len(out)<n:
        out += seed_func(i)
        i+=1
    return out[:n]

cts=[]
for off in range(0,33): cts.append((f'data_off{off}',data[off:]))
for off in range(0,33): cts.append((f'body_off{off}',body[off:]))

seeds=[('key',key),('base',base),('pwd',password),('keyhex',key.hex().encode()),('headerkey',header+key),('keyheader',key+header)]
# repeated XOR and sha256 block streams
for ctlabel,ct in cts:
    for slabel,seed in seeds:
        test(f'repeatxor {ctlabel} {slabel}', xor_with_stream(ct, (seed*((len(ct)//len(seed))+1))[:len(ct)]))
        variants=[]
        variants.append(('sha_seed_i_dec', lambda i,seed=seed: hashlib.sha256(seed+str(i).encode()).digest()))
        variants.append(('sha_seed_i_bin_be', lambda i,seed=seed: hashlib.sha256(seed+struct.pack('>I',i)).digest()))
        variants.append(('sha_seed_i_bin_le', lambda i,seed=seed: hashlib.sha256(seed+struct.pack('<I',i)).digest()))
        variants.append(('sha_i_seed_dec', lambda i,seed=seed: hashlib.sha256(str(i).encode()+seed).digest()))
        variants.append(('sha_i_seed_bin_be', lambda i,seed=seed: hashlib.sha256(struct.pack('>I',i)+seed).digest()))
        variants.append(('hmac_seed_i', lambda i,seed=seed: hmac.new(seed,struct.pack('>I',i),hashlib.sha256).digest()))
        variants.append(('sha_seed_counter_ascii', lambda i,seed=seed: hashlib.sha256(seed+b':'+str(i).encode()).digest()))
        for vlabel,fn in variants:
            st=expand_blocks(fn,len(ct))
            test(f'xorstream {ctlabel} {slabel} {vlabel}', xor_with_stream(ct,st))
# also try using first 8/12/16 bytes of body as nonce in seed
for nlen in [4,8,12,16,24,32]:
    nonce=body[:nlen]; ct=body[nlen:]
    for slabel,seed in seeds:
        for order,seed2 in [('seednonce',seed+nonce),('nonceseed',nonce+seed),('seed_header_nonce',seed+header+nonce)]:
            st=expand_blocks(lambda i,seed2=seed2: hashlib.sha256(seed2+struct.pack('>I',i)).digest(), len(ct))
            test(f'nonce-stream n={nlen} {slabel} {order}', xor_with_stream(ct,st))