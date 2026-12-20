# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: poc_20260531_092312.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-06-02T16:32:09+08:00
# Digest: 68fe8223ac26

from PIL import Image
from collections import Counter
import pathlib, shutil, subprocess, re
p=pathlib.Path('<INPUT_FILE>.png')
img=Image.open(p).convert('RGB')
print('size', img.size, 'colors', len(img.getcolors(maxcolors=1000000)))
print('top colors', Counter(img.getdata()).most_common(10))
try:
    import cv2, numpy as np
    arr=cv2.imread(str(p))
    det=cv2.QRCodeDetector()
    val, pts, straight=det.detectAndDecode(arr)
    print('cv2_qr', repr(val), 'pts', pts.tolist() if pts is not None else None)
except Exception as e:
    print('cv2_err', repr(e))
for tool in ['zbarimg','zxing']:
    print(tool, shutil.which(tool))
    if shutil.which(tool):
        r=subprocess.run([tool,str(p)], capture_output=True, text=True, timeout=30)
        print(tool, 'rc', r.returncode, 'out', r.stdout[:1000], 'err', r.stderr[:500])
# print compact binary grid by sampling 4x4 blocks if QR-like
w,h=img.size
# threshold: black as two spaces, white as block to make contrast? output 66 lines at scale4
for scale in [4,6,8]:
    if w%scale==0 and h%scale==0:
        print('ascii_scale', scale)
        for y in range(0,h,scale):
            line=''
            for x in range(0,w,scale):
                vals=[]
                for yy in range(y,min(y+scale,h)):
                    for xx in range(x,min(x+scale,w)):
                        r,g,b=img.getpixel((xx,yy)); vals.append((r+g+b)//3)
                avg=sum(vals)//len(vals)
                line += '  ' if avg>128 else '██'
            print(line)
        break
