# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: extract_chain.py
# Language: python
# Score: 9
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:32:09+08:00
# Digest: e2d7a402a9bc

#!/usr/bin/env python3
import zipfile, re, struct, binascii, pathlib, itertools, math
from PIL import Image

BASE = pathlib.Path(/root/agent-work/ctf/Forensics/InvisibleLeak)
IMG_PATH = BASE/py_attachments/attachments/poster.png
DOCX_PATH = BASE/py_attachments/attachments/notice.docx
CIPHER_HEX = c76a46ef52b009aafebc2553a0939c4e95de0b1dd6509f00f81a74638093cb6698d44a758359
ROT = list(range(8))
ZW_BITS_TO_CHAR = {00:​,01:‌,10:‍,11:﻿}
ZW_CHAR_TO_BITS = {v:k for k,v in ZW_BITS_TO_CHAR.items()}
FLAG_RE = re.compile(rb(?i)(flag|ctf|aliyunctf|alictf){[^}rn]{1,200}})

def rotl8(x,s):
    s %= 8
    return ((x << s) | (x >> (8-s))) & 0xff

def rotr8(x,s):
    s %= 8
    return ((x >> s) | ((x << (8-s)) & 0xff)) & 0xff

def fwd_transform(data, key):
    return bytes((rotl8(b, ROT[i % 8]) ^ key[i % len(key)]) for i,b in enumerate(data))

def inv_transform(data, key):
    return bytes(rotr8((b ^ key[i % len(key)]), ROT[i % 8]) for i,b in enumerate(data))

def decode_zw(text):
    chars = [c for c in text if c in ZW_CHAR_TO_BITS]
    bits = .join(ZW_CHAR_TO_BITS[c] for c in chars)
    out = bytes(int(bits[i:i+8], 2) for i in range(0, len(bits) - len(bits)%8, 8))
    return chars, bits, out

def docx_text_raw(path):
    parts=[]
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if n.endswith(.xml) or n.endswith(.rels):
                try:
                    parts.append(z.read(n).decode(utf-8, ignore))
                except Exception:
                    pass
    return n.join(parts)

def transform_img(img, n=1):
    # same as _0x1a3c one or more rounds: dst[(x+y)%W, (x+2*y)%W] = src[x,y]
    W,H = img.size
    new = img.copy()
    for _ in range(n):
        tmp = new.copy()
        ps = tmp.load(); pd = new.load()
        for x in range(W):
            for y in range(W):
                pd[(x+y)%W, (x+2*y)%W] = ps[x,y]
    return new

def inverse_transform_img(img, n=1):
    W,H = img.size
    new = img.copy()
    for _ in range(n):
        tmp = new.copy()
        ps = tmp.load(); pd = new.load()
        for x in range(W):
            for y in range(W):
                pd[x,y] = ps[(x+y)%W, (x+2*y)%W]
    return new

def extract_lsb(img, max_len=200000):
    px = img.load(); W,H = img.size
    bits=[]
    for y in range(H):
        for x in range(W):
            pix = px[x,y]
            for v in pix[:3]:
                bits.append(v & 1)
    def bits_to_bytes(bitseq, nbits=None):
        if nbits is None: nbits = len(bitseq) - len(bitseq)%8
        return bytes(sum(bitseq[i+j] << (7-j) for j in range(8)) for i in range(0, nbits, 8))
    head = bits_to_bytes(bits[:32])
    if len(head) < 4:
        return None, b, head
    L = struct.unpack(>I, head)[0]
    if L < 0 or L > max_len or 32+L*8 > len(bits):
        payload = bits_to_bytes(bits[:min(len(bits), 512)])
        return L, b, payload
    return L, bits_to_bytes(bits[32:32+L*8]), head

def printable_score(b):
    if not b: return 0
    good=sum(1 for c in b if c in brnt or 32 <= c < 127)
    return good/len(b)

def show_bytes(label,b,limit=160):
    print(f[{label}]
