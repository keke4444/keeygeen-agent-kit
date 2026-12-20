# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_cpa_trace
# Source: poc_20260531_093612.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:47:31+08:00
# Digest: 7321e9dc6f72

import numpy as np, re, itertools, heapq, math
from pathlib import Path
from Crypto.Cipher import AES
from Crypto.Util.Padding import unpad
from Crypto.Hash import SHA256, MD5
base=Path('<WORK_DIR>')
enc=(base/'flag.enc').read_bytes()
# top lists from previous sbox_hw output manually captured
sbox_top = [
[0x18,0x5f,0x79,0x1b,0xf0],[0x7a,0x6c,0x3d,0x8e,0x75],[0x73,0x24,0x81,0xe3,0x4c],[0x1c,0xf7,0x5b,0xa9,0x01],
[0x1c,0x16,0x5b,0xf8,0x7c],[0x2e,0x97,0x67,0x29,0x8a],[0x37,0x79,0x42,0x76,0xda],[0xe2,0x8a,0x3c,0xca,0xd7],
[0x76,0xd2,0x6e,0x7d,0x78],[0xe1,0x05,0xdf,0xa2,0x7c],[0x6e,0xdb,0xcd,0x03],[0x7e,0x3f,0x48,0x92],
[0x95,0x74,0xc3,0x09],[0x8e,0xfb,0x72,0xd4,0x99],[0x48,0x56,0x85,0x77,0xf7],[0x80,0x86,0x21,0x75,0xca]]
basekey=bytes(x[0] for x in sbox_top)

def score_plain(bs):
    if not bs: return -999
    printable=sum(1 for x in bs if x in b'\r\n\t' or 32<=x<127)/len(bs)
    flagbonus=80 if re.search(rb'(flag|FLAG|ctf|CTF|aliyunctf|alictf)\{',bs) else 0
    charset=sum(1 for x in bs if chr(x) in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789{}_-=+/!@#$%^&*.,:; ')/len(bs)
    padbonus=10 if len(bs)>0 and bs[-1] in range(1,17) else 0
    return printable*30+charset*20+flagbonus+padbonus

def candidates_for_key(key):
    outs=[]
    # raw keys plus simple derivations
    keyvars=[('k',key),('rev',key[::-1]),('md5_bytes',MD5.new(key).digest()),('md5_hex',MD5.new(key.hex().encode()).digest()),('sha16',SHA256.new(key).digest()[:16]),('shahex16',SHA256.new(key.hex().encode()).digest()[:16])]
    for lname,k in keyvars:
        try: outs.append((lname,'ECB_all',AES.new(k,AES.MODE_ECB).decrypt(enc)))
        except Exception: pass
        try: outs.append((lname,'CBC0_all',AES.new(k,AES.MODE_CBC,iv=b'\0'*16).decrypt(enc)))
        except Exception: pass
        try: outs.append((lname,'CBC_iv_first16',AES.new(k,AES.MODE_CBC,iv=enc[:16]).decrypt(enc[16:])))
        except Exception: pass
        try: outs.append((lname,'CBC_iv_last16',AES.new(k,AES.MODE_CBC,iv=enc[-16:]).decrypt(enc[:-16])))
        except Exception: pass
        # stream-ish and AEAD decrypt without verify for guessed layouts
        if len(enc)>32:
            try: outs.append((lname,'GCM_nonce12_taglast',AES.new(k,AES.MODE_GCM,nonce=enc[:12]).decrypt(enc[12:-16])))
            except Exception: pass
            try: outs.append((lname,'EAX_nonce16_taglast',AES.new(k,AES.MODE_EAX,nonce=enc[:16]).decrypt(enc[16:-16])))
            except Exception: pass
            try: outs.append((lname,'CCM_nonce11_taglast',AES.new(k,AES.MODE_CCM,nonce=enc[:11],mac_len=16).decrypt(enc[11:-16])))
            except Exception: pass
    scored=[]
    for lname,mode,pt in outs:
        variants=[('raw',pt)]
        try: variants.append(('unpad',unpad(pt,16)))
        except Exception: pass
        for tag,d in variants:
            scored.append((score_plain(d),lname,mode,tag,d))
    return sorted(scored, reverse=True, key=lambda x:x[0])[:3]

print('basekey',basekey.hex())
for sc,l,m,t,d in candidates_for_key(basekey)[:10]: print('BASECAND',sc,l,m,t,repr(d),d.hex())
# Search all top2^16 and top3 for a few weakest? Exhaust top2 all =65536; include top3 for weak bytes with poor ratios positions 0,8,13,14 maybe 3^4*2^12=331k.
search_lists=[]
weak={0:3,8:3,13:4,14:4,4:3,5:3}
for i,lst in enumerate(sbox_top):
    n=weak.get(i,2)
    search_lists.append(lst[:n])
print('combo_count', math.prod(len(x) for x in search_lists), [len(x) for x in search_lists])
best=[]; found=False; cnt=0
for tup in itertools.product(*search_lists):
    cnt+=1
    key=bytes(tup)
    for sc,l,m,t,d in candidates_for_key(key)[:1]:
        if len(best)<20: heapq.heappush(best,(sc,key.hex(),l,m,t,repr(d),d.hex()))
        elif sc>best[0][0]: heapq.heapreplace(best,(sc,key.hex(),l,m,t,repr(d),d.hex()))
        mm=re.search(rb'(flag|FLAG|ctf|CTF|aliyunctf|alictf)\{[^}]+\}',d)
        if mm:
            print('FOUND_FLAG',mm.group(0).decode(errors='replace'),'key',key.hex(),l,m,t,repr(d)); found=True; raise SystemExit
print('searched',cnt)
for row in sorted(best, reverse=True)[:20]:
    print('BEST',row[0],row[1],row[2],row[3],row[4],row[5],row[6])
