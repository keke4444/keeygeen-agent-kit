# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_close_primes2
# Source: poc_20260531_140520.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T17:44:36+08:00
# Digest: 13972747c191

from PIL import Image, ImageOps, ImageFilter
import numpy as np, subprocess, os
im=Image.open('recovered/flag_image.png').convert('L')
arr=np.array(im); mask=arr<245; ys,xs=np.where(mask)
x1,y1,x2,y2=xs.min(),ys.min(),xs.max(),ys.max()
# include little padding only
crop=im.crop((x1-5,y1-8,x2+5,y2+8))
for i,thr in enumerate([120,150,180,210,230]):
    img=crop.resize((crop.width*4,crop.height*4), Image.Resampling.LANCZOS)
    a=np.array(img)
    binimg=Image.fromarray(np.where(a<thr,0,255).astype('uint8'))
    path=f'recovered/text_thr{thr}.png'
    binimg.save(path)
    try:
        out=subprocess.check_output(['tesseract',path,'stdout','--psm','7','-l','eng'], stderr=subprocess.DEVNULL).decode(errors='replace').strip()
    except Exception as e:
        out='ERR '+repr(e)
    print(thr, repr(out))
# start and end ASCII at high resolution
for region,name in [((x1-5,y1-8,x1+130,y2+8),'start'),((x2-180,y1-8,x2+5,y2+8),'end')]:
    c=im.crop(region).resize(((region[2]-region[0])*3,(region[3]-region[1])*3), Image.Resampling.LANCZOS)
    a=np.array(c); b=(a<180).astype('uint8')
    h,w=b.shape; scale=3; yscale=6
    print('\nASCII',name,w,h)
    for y in range(0,h,yscale):
        line=''
        for x in range(0,w,scale):
            block=b[y:min(y+yscale,h),x:min(x+scale,w)]
            line += '█' if block.mean()>0.25 else ('▓' if block.mean()>0.08 else ' ')
        if line.strip(): print(line.rstrip())