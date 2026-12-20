# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_SecretBackup
# Source: poc_20260531_095126.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:59:52+08:00
# Digest: 5d80b3acdd2a

from PIL import Image, ImageOps
import numpy as np
from pathlib import Path
img=Image.open('dumps/inner_extracted/202501_secret_recrc.png').convert('RGB')
arr=np.array(img)
# Quantize unique colors and top colors
flat=arr.reshape(-1,3)
uniq, counts=np.unique(flat, axis=0, return_counts=True)
order=np.argsort(counts)[::-1]
print('unique', len(uniq))
for i in order[:30]:
    print(tuple(uniq[i]), int(counts[i]))
# find connected components of pixels not near white/background; maybe render text/rects
# Determine background as most common color
gray=np.array(ImageOps.grayscale(img))
# Try threshold dark and color masks
for thresh in [245,235,220,200,180,160,140,120,100]:
    mask=gray<thresh
    rows=np.where(mask.sum(axis=1)>5)[0]
    cols=np.where(mask.sum(axis=0)>5)[0]
    print('thresh',thresh,'pixels',int(mask.sum()), 'rows', (int(rows[0]),int(rows[-1])) if len(rows) else None, 'cols',(int(cols[0]),int(cols[-1])) if len(cols) else None)
# Downsample to block characters using threshold 245 or 220 multiple crops
chars=' █'
def render(mask, x0=0,y0=0,x1=None,y1=None, scale_x=4, scale_y=8):
    if x1 is None: x1=mask.shape[1]
    if y1 is None: y1=mask.shape[0]
    m=mask[y0:y1,x0:x1]
    H,W=m.shape
    lines=[]
    for y in range(0,H,scale_y):
        row=[]
        for x in range(0,W,scale_x):
            block=m[y:min(y+scale_y,H),x:min(x+scale_x,W)]
            row.append('█' if block.mean()>0.08 else ' ')
        lines.append(''.join(row).rstrip())
    return '\n'.join(lines)
for thresh in [245,220,180]:
    mask=gray<thresh
    print('\n=== render thresh',thresh,'full ===')
    print(render(mask,0,0,800,400,4,6))
# crop bands from row counts
mask=gray<220
row_counts=mask.sum(axis=1)
starts=[]; inb=False
for y,v in enumerate(row_counts>5):
    if v and not inb: s=y; inb=True
    if inb and ((not v) or y==len(row_counts)-1):
        e=y if not v else y+1
        if e-s>2: starts.append((s,e,int(row_counts[s:e].max())))
        inb=False
print('bands', starts)
for s,e,_ in starts:
    y0=max(0,s-5); y1=min(400,e+5)
    print(f'\n=== band {y0}-{y1} ===')
    print(render(mask,0,y0,800,y1,2,2))