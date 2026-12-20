import base64
import re
import os

def decode_file_simple(input_file: str, output_file: str = 'test.txt'):
    """简化版本，只进行解码并输出，不添加换行符"""
    
    # 读取文件
    with open(input_file, 'r', encoding='utf-8') as f:
        data = f.read().strip()
    
    # 多次解码
    decoded = data
    while True:
        clean = decoded.strip()
        
        # 尝试Base64
        if len(clean) % 4 == 0 and re.match(r'^[A-Za-z0-9+/]+={0,2}$', clean):
            try:
                decoded = base64.b64decode(clean).decode('utf-8')
                continue
            except:
                pass
        
        # 尝试Base32
        if len(clean) % 8 == 0 and re.match(r'^[A-Z2-7]+={0,6}$', clean):
            try:
                decoded = base64.b32decode(clean).decode('utf-8')
                continue
            except:
                pass
        
        # 尝试Base16
        if len(clean) % 2 == 0 and re.match(r'^[0-9A-Fa-f]+$', clean):
            try:
                decoded = base64.b16decode(clean.upper()).decode('utf-8')
                continue
            except:
                pass
        
        # 无法解码，停止
        break
    
    # 写入输出文件，不添加换行符
    with open(output_file, 'w', encoding='utf-8', newline='') as f:
        f.write(decoded)

# 使用示例
if os.path.exists("secenc.txt"):
    decode_file_simple("secenc.txt", "test.txt")
    print("解码完成，结果已保存到 test.txt")
else:
    print("错误: input.txt 文件不存在")
