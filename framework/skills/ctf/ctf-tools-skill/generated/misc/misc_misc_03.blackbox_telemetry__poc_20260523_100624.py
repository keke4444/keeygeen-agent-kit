# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_03.Blackbox_Telemetry_黑匣子遥测
# Source: poc_20260523_100624.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:50:30+08:00
# Digest: aa9c120497aa

import hashlib, itertools, re, binascii
ct=open('reconstructed_patched.bin.extract/enc_flag.bin','rb').read()
missions=['ZeroG-First-Launch','ZeroG First Launch','Blackbox Telemetry','blackbox telemetry','黑匣子遥测','Misc_03.Blackbox Telemetry']
passwords=['timeline-0427','timeline0427','timeline','-0427','ZeroG-First-Launch','Blackbox Telemetry','blackbox telemetry']

def xor_repeat(ct,key):
    return bytes(c ^ key[i%len(key)] for i,c in enumerate(ct))

def xor_stream_blocks(ct,key):
    out=b''; ctr=0
    while len(out)<len(ct):
        out+=hashlib.sha256(key+ctr.to_bytes(4,'big')).digest(); ctr+=1
    return bytes(a^b for a,b in zip(ct,out))

def try_all():
    for m,p in itertools.product(missions,passwords):
        base=(m+'::'+p+'::Pwnstars').encode()
        key=hashlib.sha256(base).digest()
        variants=[]
        variants.append(('xor_repeat_digest',xor_repeat(ct,key)))
        variants.append(('xor_repeat_hex',xor_repeat(ct,hashlib.sha256(base).hexdigest().encode())))
        variants.append(('xor_sha_blocks_be',xor_stream_blocks(ct,key)))
        # hash bytes directly as stream from phrase (single digest)
        variants.append(('xor_single_digest', bytes(a^b for a,b in zip(ct,key*(len(ct)//32+1)))))
        for name,pt in variants:
            if re.search(rb'(flag|Pwnsatrs|Pwnstars|CTF)\{', pt, re.I) or all(32<=x<127 or x in b'\r\n\t' for x in pt):
                print('HIT?',m,p,name,repr(pt))
try_all()
print('ct len',len(ct),'cthex',ct.hex())