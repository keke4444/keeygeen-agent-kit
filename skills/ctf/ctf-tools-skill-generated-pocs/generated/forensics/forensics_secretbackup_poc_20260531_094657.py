# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_SecretBackup
# Source: poc_20260531_094657.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:18:04+08:00
# Digest: f46b01ae17a7

import subprocess, os, sys, re
from pathlib import Path
from PIL import Image, ImageOps, ImageEnhance
import numpy as np
img_path=Path('dumps/inner_extracted/202501_secret_recrc.png')
outdir=Path('dumps/analysis'); outdir.mkdir(parents=True, exist_ok=True)
im=Image.open(img_path).convert('RGB')
# save useful visual transforms
transforms={
 'gray': ImageOps.grayscale(im),
 'invert': ImageOps.invert(im),
 'autocontrast': ImageOps.autocontrast(im),
 'gray_autocontrast': ImageOps.autocontrast(ImageOps.grayscale(im)),
}
# threshold around non-white / dark
gray=np.array(ImageOps.grayscale(im))
for t in [32,64,96,128,160,192,224]:
    transforms[f'thresh_{t}']=Image.fromarray(np.where(gray<t,0,255).astype('uint8'),'L')
# channels and bitplanes
arr=np.array(im)
for ci,c in enumerate('rgb'):
    chan=arr[:,:,ci]
    transforms[f'chan_{c}']=Image.fromarray(chan,'L')
    for bit in range(8):
        transforms[f'bit_{c}{bit}']=Image.fromarray(((chan>>bit)&1).astype('uint8')*255,'L')
for name,img in transforms.items():
    p=outdir/f'{name}.png'; img.save(p)
# ascii preview from grayscale autocontrast
def ascii_preview(image, w=100, h=50):
    g=ImageOps.grayscale(image).resize((w,h))
    a=np.array(g)
    chars='@%#*+=-:. '
    lines=[]
    for row in a:
        lines.append(''.join(chars[v*len(chars)//256] for v in row))
    return '\n'.join(lines)
summary=[]
summary.append(f'Image size={im.size} unique_colors={len(set(im.getdata()))}\n')
summary.append('RGB min/max/mean/std: '+str([(int(arr[:,:,i].min()), int(arr[:,:,i].max()), float(arr[:,:,i].mean()), float(arr[:,:,i].std())) for i in range(3)])+'\n')
summary.append('ASCII gray_autocontrast:\n'+ascii_preview(transforms['gray_autocontrast'])+'\n')
# connected bbox of non-white and non-black-ish
for label,mask in [('dark',gray<200),('nonwhite',gray<250),('not_mid',np.abs(gray-255)>5)]:
    ys,xs=np.where(mask)
    if len(xs): summary.append(f'{label} bbox x={xs.min()}..{xs.max()} y={ys.min()}..{ys.max()} count={len(xs)}\n')
# try OCR/QR external commands
cmds=[
 f'tesseract {img_path} stdout --psm 6 2>/dev/null | head -50',
 f'tesseract {outdir/"gray_autocontrast.png"} stdout --psm 6 2>/dev/null | head -50',
 f'zbarimg -q {img_path} 2>/dev/null | head -20',
 f'zbarimg -q {outdir/"gray_autocontrast.png"} 2>/dev/null | head -20',
]
for cmd in cmds:
    try:
        r=subprocess.run(cmd,shell=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=30).stdout
    except Exception as e: r=f'ERR {e}\n'
    summary.append(f'== {cmd} ==\n{r}\n')
Path('dumps/analysis/visual_summary.txt').write_text(''.join(summary), errors='ignore')
print(''.join(summary)[:12000])
print('saved transforms:', len(transforms), 'in', outdir)