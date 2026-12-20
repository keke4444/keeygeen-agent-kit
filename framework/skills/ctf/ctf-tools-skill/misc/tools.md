# MISC工具详解

本目录包含杂项CTF题目中常用的工具，涵盖RSA加解密、图片处理、编码解码等类别。

## 目录结构

```
misc/
├── RSA工具/           # RSA相关攻击脚本
├── 图片处理/          # 隐写和图片分析工具
├── 编码工具/          # Base系列和其他编码
└── blind_watermark/    # 盲水印工具
```

## RSA工具详解

### rsa_decrypt.py - 标准RSA解密

**原理**: 直接使用私钥d解密RSA密文

**公式**: m = c^d mod n

**使用方法**:
```python
# 修改脚本中的变量
p = ...  # 大素数p
q = ...  # 大素数q
e = ...  # 公钥指数
c = ...  # 密文
# 运行脚本即可得到明文
```

### rsa_common_modulus.py - 共模攻击

**原理**: 当同一明文m用两个互质的指数e1、e2加密时:
- c1 = m^e1 mod n
- c2 = m^e2 mod n

通过扩展欧几里得算法求出e1、e2的线性组合，得到m。

**公式**: m = c1^s1 * c2^s2 mod n (s1、s2由扩展欧几里得得到)

**使用方法**:
```python
n = ...
e1 = ...
e2 = ...
c1 = ...
c2 = ...
# 运行脚本得到明文m
```

### rsa_e_n_not_coprime.py - e与n不互质

**原理**: 当gcd(e, φ(n)) = g > 1时:
1. 计算φ(n)的倍数kg
2. 求e' = e/g
3. 计算d' = e'^(-1) mod kg
4. 得到m^g = c^d' mod n
5. 对m^g开g次方根

### low_decryption_exponent.py - Wiener攻击

**原理**: 当d < n^(1/4)/3时，连分数展开可以恢复d

**使用条件**: 解密指数d很小的情况

### small_message_attack.py - 小明文攻击

**原理**: 当m^e < n时(即m < n^(1/e))，可以直接求e次方根得到m

**使用条件**: 明文较小的情况

### public_key_parse.py - 公钥解析

**功能**: 从PEM格式公钥提取n和e

**使用方法**:
```bash
python3 public_key_parse.py
# 需要在同目录放置public.key文件
```

## 图片处理工具

### image_matrix_transpose.py - 块交换转置

**原理**: 将图片分成8x8的小块，交换特定块的位置来隐藏/提取信息

**使用方法**:
```python
image = "input.jpg"   # 修改为实际输入图片路径
output = "output.jpg" # 修改为期望的输出路径
```

### image_dimension_bf1.py - PNG宽高爆破

**原理**: PNG图片的CRC校验基于宽高值，当宽高被错误修改时，CRC会不匹配。通过枚举所有可能的宽高组合，找到CRC匹配的正确值。

**使用方法**:
```python
crcbp = open("image.png", "rb").read()
# 从字节29-32读取原始CRC
crc32frombp = int(crcbp[29:33].hex(), 16)
# 枚举宽高进行爆破
```

### image_average_stacking.py - 图片叠加

**原理**: 多张图片中隐藏的信息通过叠加平均可以增强可见度

**使用场景**: 幻灯片类隐写或帧叠加

### extract_odd_bytes.py - LSB提取

**原理**: 提取图片中奇数位的像素值，通常用于LSB隐写检测

## 盲水印工具

### blind_watermark/bwmforpy3.py

**功能**: 双图盲水印提取与嵌入

**安装依赖**:
```bash
pip install opencv-python numpy
```

**提取水印**:
```bash
python3 bwmforpy3.py extract original.png watermarked.png extracted.png
```

**嵌入水印**:
```bash
python3 bwmforpy3.py embed original.png watermark.png output.png
```

## 编码工具

### chained_base_decode.py

**功能**: 自动尝试Base64 → Base32 → Base16连续解码

**使用方法**:
```python
# 方法1: 修改脚本中的文件名
if os.path.exists("secenc.txt"):
    decode_file_simple("secenc.txt", "test.txt")

# 方法2: 直接传入字符串
data = "base64编码数据..."
```

### base_chained_decode.py

**功能**: 完整的Base16/32/64/85连续解密

**特点**: 支持更多编码格式的连续解码

### custom_base64_decode.py

**功能**: 自定义base64字符映射表

**使用场景**: 非标准base64编码，如:
- 字符集替换 (如A-Z后接a-z后接0-9后接+/=)
- 顺序改变的自定义表

### zip_tail_base64_decode.py

**功能**: 从ZIP文件尾部读取隐藏的base64数据

**使用场景**: 隐藏在压缩包末尾的信息

## 辅助工具

### remove_0x_prefix.py

**功能**: 去除文本中的"0x"前缀，便于后续处理

### draw_by_offset.py

**功能**: 根据坐标偏移量绘制图像

**使用场景**: 从提取的坐标数据重建图片

### extract_offset_and_draw.py

**功能**: 从数据中提取偏移量信息并绘制

**使用场景**: 与draw_by_offset.py配合使用
