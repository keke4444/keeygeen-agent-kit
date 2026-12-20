import zlib
import struct
import sys
from pathlib import Path

# 同时爆破宽度和高度
filename = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("input.png")
target_crc = int(sys.argv[2], 16) if len(sys.argv) > 2 else 0xE14A4C0B
with open(filename, 'rb') as f:
    all_b = f.read()
    data = bytearray(all_b[12:29])
    n = 4095
    for w in range(n):
        width = bytearray(struct.pack('>i', w))
        for h in range(n):
            height = bytearray(struct.pack('>i', h))
            for x in range(4):
                data[x + 4] = width[x]
                data[x + 8] = height[x]
            crc32result = zlib.crc32(data)
            if crc32result == target_crc:
                print("宽为：", end='')
                print(width, end=' ')
                print(int.from_bytes(width, byteorder='big'))
                print("高为：", end='')
                print(height, end=' ')
                print(int.from_bytes(height, byteorder='big'))

