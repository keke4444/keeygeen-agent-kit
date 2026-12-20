import re
 
# 定义给定的正则表达式模式
preg = '[0-9]|[a-z]|\^|\+|\~|\$|\[|\]|\{|\}|\&|\-'
 
# 初始化内容字符串
content = ''
 
# 循环遍历ASCII码表中的所有字符对
for i in range(256):
    for j in range(256):
        # 如果字符i和j不匹配给定的正则表达式模式
        if not (re.match(preg,chr(i),re.I) or re.match(preg,chr(j),re.I)):
            # 将字符i和j进行按位或运算，得到新的字符k
            k = i | j
            # 如果字符k是ASCII可见字符（范围在32到126之间）
            if k >= 32 and k <= 126:
                # 将字符i和j转换为十六进制形式，并拼接成url编码
                a = '%' + hex(i)[2:].zfill(2)
                b = '%' + hex(j)[2:].zfill(2)
                # 将k对应的字符和i、j转换拼接结果写入txt文件
                content += (chr(k) + ' '+ a + ' ' + b + '\n')
 
# 打开名为'rce_or.txt'的文件，以写入模式打开，如果文件不存在则创建
f = open('可用字符映射表.txt', 'w')
# 将生成的内容写入文件
f.write(content)
# 关闭文件
f.close()
