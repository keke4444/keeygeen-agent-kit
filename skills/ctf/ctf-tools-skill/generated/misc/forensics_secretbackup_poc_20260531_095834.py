# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_SecretBackup
# Source: poc_20260531_095834.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:59:52+08:00
# Digest: 2f1d0f56b50b

from pathlib import Path
import struct,zlib
from PIL import Image, ImageOps
import numpy as np, subprocess, re
p=Path('dumps/inner_extracted/202501_secret_recrc.png')
data=p.read_bytes(); pos=8; idat=b''
while pos+8<=len(data):
    ln=struct.unpack('>I',data[pos:pos+4])[0]; typ=data[pos+4:pos+8]; body=data[pos+8:pos+8+ln]
    if typ==b'IDAT': idat+=body
    pos += 12+ln
raw=zlib.decompress(idat)
W,H,BPP=800,400,3
rowbytes=W*BPP
expected=H*(1+rowbytes)
hidden_raw=raw[expected:expected*2]
outdir=Path('dumps/analysis/hidden_extra'); outdir.mkdir(parents=True, exist_ok=True)

def paeth(a,b,c):
    p=a+b-c; pa=abs(p-a); pb=abs(p-b); pc=abs(p-c)
    if pa<=pb and pa<=pc: return a
    if pb<=pc: return b
    return c

def unfilter(scan):
    rows=[]; prev=bytearray(rowbytes); off=0; filters=[]
    for y in range(H):
        f=scan[off]; off+=1; cur=bytearray(scan[off:off+rowbytes]); off+=rowbytes; filters.append(f)
        recon=bytearray(rowbytes)
        for i,x in enumerate(cur):
            left=recon[i-BPP] if i>=BPP else 0
            up=prev[i]
            ul=prev[i-BPP] if i>=BPP else 0
            if f==0: val=x
            elif f==1: val=(x+left)&255
            elif f==2: val=(x+up)&255
            elif f==3: val=(x+((left+up)//2))&255
            elif f==4: val=(x+paeth(left,up,ul))&255
            else: raise ValueError(f'bad filter {f} at row {y}')
            recon[i]=val
        rows.append(bytes(recon)); prev=recon
    return b''.join(rows), filters
for name,scan in [('visible_half',raw[:expected]),('hidden_half',hidden_raw)]:
    pix,filters=unfilter(scan)
    img=Image.frombytes('RGB',(W,H),pix)
    img.save(outdir/f'{name}.png')
    ImageOps.autocontrast(ImageOps.grayscale(img)).save(outdir/f'{name}_gray_auto.png')
    print(name,'saved',outdir/f'{name}.png','filters', {i:filters.count(i) for i in set(filters)}, 'unique', len(set(img.getdata())))
    # OCR if available
    for target in [outdir/f'{name}.png', outdir/f'{name}_gray_auto.png']:
        for psm in [6,3,11,12]:
            try:
                o=subprocess.run(['tesseract',str(target),'stdout','--psm',str(psm)],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,timeout=30).stdout.strip()
            except Exception as e: o=''
            if o:
                print('OCR',target.name,'psm',psm,':')
                print(o[:2000])
    # strings-like search on pixels
    b=pix
    hits=re.findall(rb'(?i)(?:flag|ctf|aliyunctf|alictf)\{[^}]+\}', b)
    print('pixel flag hits', hits)
print('done')