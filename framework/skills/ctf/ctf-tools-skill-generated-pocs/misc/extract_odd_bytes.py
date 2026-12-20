
with open('1.png', 'rb') as f:
    data = f.read()

# 提取每个字节的高 4 位，并每两个组合成一个新字节
# 如 0x59 0x00 -> 0x50 ('P')
extracted = bytes((data[i] & 0xF0) | (data[i+1] >> 4) for i in range(0, len(data), 2))

with open('12.png', 'wb') as f:
    f.write(extracted)

print("提取完成。")



