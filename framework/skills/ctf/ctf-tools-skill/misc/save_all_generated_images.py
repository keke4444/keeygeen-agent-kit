import zlib
import struct
import sys
from pathlib import Path


filename = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("input.gif")
output_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("generated")
output_dir.mkdir(parents=True, exist_ok=True)
with open(filename, 'rb') as f:
    all_b = f.read()
    # w = all_b[16:20]
    # h = all_b[20:24]
    for i in range(900,1000 ):
        name = str(i) + ".gif"    #这一行注意改图片后缀
        f1 = open(output_dir / name, "wb")#all_b[:42]只保留宽和高的一个
        im = all_b[:45] + struct.pack('>h', i)[::-1] + all_b[40:]#如all_b[:16]保留前16字节+jpg,gif用h/png,bmp用i+all_b[20:]保留后20字节
        f1.write(im)#如是小端序还要在struct.pack('>h', i)后加上[::-1]
        f1.close()
