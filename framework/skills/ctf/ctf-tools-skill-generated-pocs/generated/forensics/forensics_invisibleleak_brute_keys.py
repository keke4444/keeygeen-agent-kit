# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: brute_keys.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: brute, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:32:09+08:00
# Digest: 5f2fa849392f

#!/usr/bin/env python3
import re, base64, itertools, hashlib
C=bytes.fromhex("c76a46ef52b009aafebc2553a0939c4e95de0b1dd6509f00f81a74638093cb6698d44a758359")
D=bytes.fromhex("c9d0e1f2a3b4c5d6")
Q=bytes.fromhex("a1b2c3d4e5f60718")
ROT=list(range(8))
FLAG=re.compile(rb"(?i)(flag|ctf|aliyunctf|alictf)\{[^}\r\n]{1,200}\}")
def rotl(x,s):
    s%=8; return ((x<<s)|(x>>(8-s)))&255
def rotr(x,s):
    s%=8; return ((x>>s)|((x<<(8-s))&255))&255
def enc(data,key,rot=ROT): return bytes((rotl(b,rot[i%len(rot)]) ^ key[i%len(key)]) for i,b in enumerate(data))
def dec(data,key,rot=ROT): return bytes(rotr((b ^ key[i%len(key)]),rot[i%len(rot)]) for i,b in enumerate(data))
def xor(a,b): return bytes(x^y for x,y in zip(a,b))
def inter(a,b): return bytes(sum(([x,y] for x,y in zip(a,b)), []))
def score(b):
    return sum(c in b"\r\n\t" or 32<=c<127 for c in b)/len(b)
keys=[]
def add(name,k):
    if k and (name,k) not in keys: keys.append((name,k))
for name,k in [("D",D),("Q",Q),("DxorQ",xor(D,Q)),("DaddQ",bytes((x+y)&255 for x,y in zip(D,Q))),("DsubQ",bytes((x-y)&255 for x,y in zip(D,Q))),("QsubD",bytes((y-x)&255 for x,y in zip(D,Q))),("DcatQ",D+Q),("QcatD",Q+D),("DinterQ",inter(D,Q)),("QinterD",inter(Q,D)),("Dascii",D.hex().encode()),("Qascii",Q.hex().encode()),("asciicat",D.hex().encode()+Q.hex().encode()),("qasciicat",Q.hex().encode()+D.hex().encode())]: add(name,k)
for hname,hdata in [("md5_DQ",D+Q),("md5_QD",Q+D),("sha1_DQ",D+Q),("sha256_DQ",D+Q)]:
    if hname.startswith("md5"): add(hname, hashlib.md5(hdata).digest())
    elif hname.startswith("sha1"): add(hname, hashlib.sha1(hdata).digest())
    else: add(hname, hashlib.sha256(hdata).digest())
# include base encodings of pieces
for nm,k in list(keys):
    add(nm+"_b64", base64.b64encode(k))
    add(nm+"_b85", base64.b85encode(k))
rots=[]
base=list(range(8))
for rname,r in [("01234567",base),("76543210",base[::-1]),("11111111",[1]*8),("33333333",[3]*8),("44444444",[4]*8),("00000000",[0]*8)]: rots.append((rname,r))
for name,k in keys:
    for rname,r in rots:
        for mode,func in [("dec",dec),("enc",enc)]:
            out=func(C,k,r)
            m=FLAG.search(out)
            s=score(out)
            if m or s>0.75 or b"flag" in out.lower() or b"ctf" in out.lower():
                print("HIT",mode,name,rname,"score",s,"key",k.hex(),"out",repr(out))
# try double decrypt with D/Q combos
for n1,k1 in keys[:20]:
  for n2,k2 in keys[:20]:
    out=dec(dec(C,k1),k2)
    m=FLAG.search(out)
    s=score(out)
    if m or s>0.75:
        print("DOUBLE",n1,n2,s,repr(out))
