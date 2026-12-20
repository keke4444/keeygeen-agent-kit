# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: poc_20260531_092241.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:07:45+08:00
# Digest: c4aba74c6014

import pathlib, struct, zipfile, re
from PIL import Image
BASE=pathlib.Path('<WORK_DIR>')
IMG_PATH=BASE/'py_attachments/attachments/poster.png'
OUT=BASE/'extracted_payload_inv7.png'

def inv_img(img,n=7):
    W,H=img.size; new=img.copy()
    for _ in range(n):
        tmp=new.copy(); ps=tmp.load(); pd=new.load()
        for x in range(W):
            for y in range(W):
                pd[x,y]=ps[(x+y)%W,(x+2*y)%W]
    return new

def extract(img):
    bits=[]; px=img.load(); W,H=img.size
    for y in range(H):
        for x in range(W):
            for v in px[x,y][:3]: bits.append(v&1)
    def btb(start,nb):
        return bytes(sum(bits[i+j]<<(7-j) for j in range(8)) for i in range(start,start+nb,8))
    L=struct.unpack('>I', btb(0,32))[0]
    return L, btb(32,L*8)
img=Image.open(IMG_PATH).convert('RGB')
L,p=extract(inv_img(img,7))
OUT.write_bytes(p)
print('saved', OUT, 'len', L, 'magic', p[:16].hex())
print('flag regex in raw', re.findall(rb'(?i)(flag|ctf|aliyunctf|alictf)\{[^}]+\}', p))
