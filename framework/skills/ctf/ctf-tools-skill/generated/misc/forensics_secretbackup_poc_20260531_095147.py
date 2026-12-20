# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_SecretBackup
# Source: poc_20260531_095147.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:59:52+08:00
# Digest: 450ae44724ed

from PIL import Image, ImageOps
import numpy as np
img=Image.open('dumps/inner_extracted/202501_secret_recrc.png').convert('RGB')
gray=np.array(ImageOps.grayscale(img))
mask=gray<220
# identify horizontal bands with dark-ish pixels
row_counts=mask.sum(axis=1)
bands=[]; inb=False
for y,v in enumerate(row_counts>5):
    if v and not inb: s=y; inb=True
    if inb and ((not v) or y==len(row_counts)-1):
        e=y if not v else y+1
        if e-s>2: bands.append((s,e,int(row_counts[s:e].max()),int(row_counts[s:e].sum())))
        inb=False
print('bands:', bands)
# identify connected components bbox via simple flood fill for dark pixels threshold 220 downsample? use scipy if available
# render function with unicode quadrant-ish density characters
levels=' .:-=+*#%@'
def render_crop(x0,y0,x1,y1,cw=3,ch=3,thr=220):
    m=(gray[y0:y1,x0:x1] < thr).astype(float)
    H,W=m.shape; lines=[]
    for y in range(0,H,ch):
        row=[]
        for x in range(0,W,cw):
            v=m[y:min(y+ch,H),x:min(x+cw,W)].mean()
            row.append(levels[min(len(levels)-1,int(v*(len(levels)-1)))])
        lines.append(''.join(row).rstrip())
    return '\n'.join(lines)
# render known areas from ascii: top title 30-80, table 90-155, rows 170-350, bottom 350-390
crops=[('top',40,25,760,85,2,2,245),('table',40,90,760,155,2,2,230),('rows1',40,160,760,235,2,2,230),('rows2',40,230,760,315,2,2,230),('bottom',40,330,760,390,2,2,230)]
for name,x0,y0,x1,y1,cw,ch,thr in crops:
    print(f'\n=== {name} x{x0}-{x1} y{y0}-{y1} thr{thr} ===')
    print(render_crop(x0,y0,x1,y1,cw,ch,thr))
