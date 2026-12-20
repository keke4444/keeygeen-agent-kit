# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_InvisibleLeak
# Source: poc_20260531_092252.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract, payload; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T16:07:45+08:00
# Digest: 17c166e1a854

from PIL import Image
import pathlib, collections
img=Image.open('<INPUT_FILE>.png').convert('RGB')
print(img.size, img.mode)
# dump small image as ascii by luminance and also if binary pixels
w,h=img.size
chars=' .:-=+*#%@'
for y in range(h):
    line=''
    for x in range(w):
        r,g,b=img.getpixel((x,y)); lum=(r+g+b)//3
        line += chars[lum*len(chars)//256 if lum<256 else -1]
    print(line)
