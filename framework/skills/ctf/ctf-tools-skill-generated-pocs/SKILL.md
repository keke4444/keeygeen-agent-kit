---
name: ctf-tools-skill
description: CTF 脚本库与 Python 沙箱层。需要复用或编写 RSA、图片隐写、编码、SQL 注入、PHP、Web/Pwn/Reverse/Misc 辅助脚本时加载；成功解题后的高价值脚本会自动沉淀到 generated/。
license: MIT
metadata:
  version: "1.0.0"
  category: ctf-tools
  author: CTF Tools Collection
triggers:
  - RSA解密
  - RSA共模攻击
  - 图片矩阵转置
  - 宽高爆破
  - 盲水印
  - 盲注
  - SQL注入
  - PHP webshell
  - 图片马
  - 反序列化
  - base64连续解码
  - 条件竞争
---

# CTF脚本工具集

本 skill 是 CHYing-agent 架构里的脚本库 / Python 沙箱层，给 `ctf-web`、`ctf-pwn`、`ctf-reverse`、`ctf-crypto`、`ctf-forensics`、`ctf-misc` 等专项 skill 提供可执行脚本支撑。

使用原则：
- 需要快速验证算法、批量处理附件、写 exploit、解析二进制/流量/图片时，先加载本 skill。
- 复用本 skill 或 `generated/` 中已有脚本时，优先调用 `mcp__chying__use_library_script` 复制到当前题目的 `library_scripts/`，不要手动 `cp` 工具库文件。
- 对复制来的脚本做小改动时，只改当前题目 `library_scripts/` 里的副本，保留原始工具库干净可复用；验证后调用 `mcp__chying__mark_script_result` 标记有效或无效。
- 自己为当前题临时新写的脚本放在当前题目目录或 `poc_scripts/`；这些才是成功归档时的候选脚本。
- 成功找到 flag 后，ScriptCurator 会评估当前题目中新写或修改的脚本；有复用价值的脚本会脱敏并收录到 `generated/`。
- 自动收录脚本只作为候选工具，复用前必须重新检查参数、目标地址、flag 格式和比赛授权范围。

## Kali / CHYing-agent 使用约定

在 CHYing-agent 的 Kali 本机执行模式下使用本 skill 时：
- 优先使用 `bash`、`python3`、`php` 命令，不使用 PowerShell、Chocolatey 或 Windows 盘符路径。
- 默认把当前题目的工作目录当作输入/输出目录；需要临时文件时使用 `/tmp/`。
- 如果示例里出现 `C:/CTF/`、`C:/Windows/Temp/`、`C:/Users/...`，分别改为当前题目目录、`/tmp/`、`/root/agent-work/`。
- 脚本优先通过命令行参数传入文件路径，例如 `python3 misc/image_flip_vertical.py input.png out.png`。
- 对脚本做小改动时，优先复制到当前题目工作目录再修改，避免污染工具原件。

## 脚本目录结构

```
ctf-tools-skill/
├── misc/          # 杂项工具(RSA/图片处理/编码)
├── php/           # PHP webshell/反序列化工具
├── sql/           # SQL注入盲注工具
└── generated/     # 成功解题后自动收录的高价值脚本
```

## 自动收录脚本

当主攻手 agent 成功解出题目并确认 flag 后，后端会执行 `ScriptCurator` 顾问评估：

1. 只扫描当前题目工作目录，不扫描整台 Kali。
2. 优先考虑本轮解题期间新写或修改的 `.py`、`.php`、`.sh`、`.js` 等脚本。
3. 按通用性、是否有参数入口、是否使用 CTF 常用库、是否包含可复用函数等打分。
4. 自动拒绝硬编码 flag、疑似密钥/token、破坏性命令或明显只适用于单题答案的脚本。
5. 对收录内容做脱敏：flag、目标 URL/IP、比赛实例域名、Windows 路径、Kali 本机路径、临时路径、cookie/token/password/session、实例 ID 等都替换为占位符。
6. 尽量保留脚本的配置区、参数说明和注释；复用前必须按当前题目重新填写输入输出路径、目标地址和参数。
7. 跳过 `library_scripts/` 中通过脚本库复制来的副本，并用内容指纹避免把库中已有脚本再次收录。
8. 保存到 `generated/<category>/`，写入脚本档案，并追加到 `generated/INDEX.md`。

默认开启。需要关闭时，在 `.env` 中设置：

```bash
ENABLE_SCRIPT_CURATOR=0
```

---

## MISC目录 - 杂项工具

### RSA加解密脚本

#### rsa_decrypt.py
- **功能**: 标准RSA解密
- **使用场景**: 已知p、q、e、c，解密得到明文
- **输入**: 在脚本中修改p、q、e、c变量
- **输出**: 明文字节串

```python
# 修改脚本中的参数
p = 1309685768169...
q = 1210097727354...
e = 14606334023791426
c = 1140238995559...
```

#### rsa_common_modulus.py
- **功能**: RSA共模攻击
- **使用场景**: 同一n用不同e加密同一明文
- **输入**: 两个密文c1、c2，两个指数e1、e2，模数n
- **输出**: 恢复的明文

#### rsa_e_n_not_coprime.py
- **功能**: e和n不互质时的RSA攻击
- **使用场景**: gcd(e, φ(n)) > 1
- **输入**: e、n、c
- **输出**: 明文

#### rsa_plaintext_decode.py
- **功能**: RSA明文解码
- **使用场景**: 解密后得到的长整数需要转为字符串
- **输入**: 解密后的长整数m
- **输出**: 原始字符串

#### low_decryption_exponent.py
- **功能**: 低解密指数攻击(Wiener)
- **使用场景**: d较小(小于n^(1/4))时使用
- **输入**: n、e、c
- **输出**: 明文

#### small_message_attack.py
- **功能**: 小明文攻击
- **使用场景**: 明文m < n^(1/e)，可立方根直接求
- **输入**: e、n、c
- **输出**: 明文

#### public_key_parse.py
- **功能**: 解析PEM格式公钥
- **使用场景**: 从公钥文件提取n和e
- **输入**: public.key文件
- **输出**: n和e的值

```bash
python3 public_key_parse.py
# 需要在同目录放置public.key文件
```

#### base_chained_decode.py
- **功能**: Base16/32/64/85连续解密
- **使用场景**: 加密数据经过多层编码
- **输入**: enc.txt文件或直接修改脚本中的数据
- **输出**: 解码后的结果

#### chained_base_decode.py
- **功能**: 简化版连续base解码
- **使用场景**: 快速尝试Base64/32/16连续解码
- **输入**: secenc.txt文件
- **输出**: test.txt结果文件

#### custom_base64_decode.py
- **功能**: 自定义base64对照表解密
- **使用场景**: 非标准base64编码(如A-Za-z0-9+/后替换字符)
- **输入**: 密文和自定义对照表
- **输出**: 解码结果

#### zip_tail_base64_decode.py
- **功能**: 读取ZIP文件尾部的base64数据并解码
- **使用场景**: 隐藏在ZIP末尾的数据
- **输入**: ZIP文件
- **输出**: 解码后的原始数据

#### remove_0x_prefix.py
- **功能**: 文本去除0x前缀
- **使用场景**: 清理十六进制数据格式
- **输入**: 包含0x的数据
- **输出**: 纯十六进制字符串

---

### 图片处理脚本

#### image_matrix_transpose.py
- **功能**: 8x8块图片矩阵转置
- **使用场景**: 隐藏信息通过块交换
- **输入**: 修改脚本中的image和output变量
- **输出**: 转置后的图片

```python
image = "input.jpg"   # 输入图片
output = "output.jpg" # 输出图片
```

#### image_matrix_transpose_advanced.py
- **功能**: 任意大小和方式图片矩阵转置
- **使用场景**: 更复杂的块交换隐写
- **输入**: 输入图片路径、输出路径、转置方式
- **输出**: 处理后的图片

#### image_dimension_bf1.py
- **功能**: PNG宽高爆破(方法1)
- **使用场景**: CRC校验失败，图片宽高被修改
- **输入**: 图片路径，默认读取当前目录的 `misc29.gif`
- **输出**: 正确的宽高值

```bash
python3 misc/image_dimension_bf1.py ./misc29.gif
```

#### image_dimension_bf2.py
- **功能**: PNG宽高爆破(方法2)
- **使用场景**: 备选的宽高恢复方法
- **输入**: 图片文件
- **输出**: 正确的宽高值

#### image_average_stacking.py
- **功能**: 图片平均叠加
- **使用场景**: 从多张图片中提取隐藏信息
- **输入**: 多张图片文件
- **输出**: 叠加后的结果图

#### image_flip_vertical.py
- **功能**: 将图片上下翻转
- **使用场景**: 信息隐藏在翻转的图片中
- **输入**: 输入图片路径
- **输出**: 翻转后的图片

#### extract_odd_bytes.py
- **功能**: 提取图片中奇数位的内容
- **使用场景**: LSB隐写(仅提取奇数位)
- **输入**: 图片文件
- **输出**: 提取的字节数据

#### extract_offset_and_draw.py
- **功能**: 提取偏移量并作图
- **使用场景**: 从数据中提取坐标信息绘制图片
- **输入**: 数据文件或直接修改脚本中的数据
- **输出**: 生成的图片

#### draw_by_offset.py
- **功能**: 根据偏移量作图
- **使用场景**: 坐标数据绘制
- **输入**: 偏移量数据
- **输出**: 生成的图片

#### save_all_generated_images.py
- **功能**: 保存所有生成图片
- **使用场景**: 批量保存处理结果
- **输入**: 图片数据列表
- **输出**: 多个图片文件

---

### 盲水印脚本

#### blind_watermark/bwmforpy3.py
- **功能**: 盲水印提取/嵌入(Python 3)
- **使用场景**: 双图盲水印攻击
- **输入**: 原始图片+含水印图片 或 原始图片+水印图片
- **输出**: 提取的水印或嵌入后的图片

```bash
# 提取水印
python3 bwmforpy3.py extract original.png embedded.png extracted.png

# 嵌入水印
python3 bwmforpy3.py embed original.png watermark.png output.png
```

**依赖安装**: `pip install opencv-python numpy`

---

## PHP目录 - WebShell与反序列化工具

### WebShell生成脚本

#### image_shell_generator.php
- **功能**: 生成图片马(PHP代码嵌入图片)
- **使用场景**: 文件上传绕过，需要生成图片格式的webshell
- **输入**: PHP代码、原始图片
- **输出**: 包含webshell的图片文件

#### generate_image_shell.py
- **功能**: Python版图片马生成
- **使用场景**: 更灵活的图片马生成
- **输入**: 原始图片、webshell代码
- **输出**: 混淆的图片webshell

#### 二次渲染图片马.php
- **功能**: 对抗二次渲染的图片马
- **使用场景**: 服务器会对上传图片进行二次渲染
- **输入**: 原始GIF/PNG和webshell代码
- **输出**: 绕过二次渲染的图片

### 一句话木马模板

#### simple_shell.php (原123.php)
```php
<?php @eval($_POST['cmd']); ?>
```

#### obfuscated_shell.php (原234.php)
- **功能**: 混淆的一句话木马
- **使用场景**: 基础检测绕过

#### qsd_backdoor.php
- **功能**: 哥斯拉webshell
- **使用场景**: 需要专用客户端连接

#### php_backdoor.php
- **功能**: 标准php backdoor
- **使用场景**: 命令执行

#### php_reverse_shell.php
- **功能**: PHP反弹shell
- **使用场景**: 得到webshell后反弹shell到攻击者机器
- **配置**: 修改IP和端口

```php
# 修改反弹地址
$ip = "YOUR_IP";
$port = YOUR_PORT;
```

### 文件上传相关

#### 上传文件.html
- **功能**: 文件上传测试表单
- **使用场景**: 本地测试文件上传功能

#### findsocket/php-findsock-shell.php
- **功能**: 寻找socket并执行命令
- **使用场景**: 需要找到已有连接的情况

### 反序列化工具

#### unserialize_encoding.php
- **功能**: PHP反序列化编码工具
- **使用场景**: 生成特定格式的反序列化payload
- **输入**: 对象类名和属性值
- **输出**: 序列化字符串(含URL编码)

#### unserialize_encoding2.php
- **功能**: 反序列化编码变体2
- **使用场景**: 不同的编码方式

#### single_var_unserialize.php
- **功能**: 单个变量反序列编码
- **使用场景**: 简单的反序列化利用

#### reflection_pop_chain.php
- **功能**: 使用反射的POP链反序列化
- **使用场景**: 复杂的反序列化pop链构造

#### find_magic_methods.php
- **功能**: 寻找魔术方法的内置类
- **使用场景**: PHP反序列化pop链挖掘

#### ucs2le_to_ucs2be.php
- **功能**: UCS-2LE转UCS-2BE编码转换
- **使用场景**: 字符编码绕过

### 其他工具

#### char_mapping_generator.php / char_mapping_generator.py
- **功能**: 生成可用字符映射表
- **使用场景**: 生成特定字符集的编码映射

#### race_condition.py
- **功能**: 条件竞争攻击脚本
- **使用场景**: 文件上传/并发竞争条件漏洞
- **输入**: 修改URL和payload
- **输出**: 并发请求执行结果

```python
# 配置
url1 = "http://target/index.php"
url2 = "http://target/upload"
sess = 'session_name'
```

#### rce_attack_script.py
- **功能**: 远程命令执行攻击脚本
- **使用场景**: RCE漏洞利用

### Shell后缀绕过

#### shell_suffix_bypass.txt
- **功能**: 常用shell后缀绕过方式汇总
- **内容**: php2、phtml、.htaccess等绕过方法

#### common_php_shells.txt
- **功能**: 常用PHP一句话木马汇总
- **内容**: 多种形态的一句话木马示例

---

## SQL目录 - SQL注入工具

### 布尔盲注脚本

#### boolean_blind_sqli.py
- **功能**: SQL布尔盲注
- **使用场景**: 无回显但有布尔真假响应
- **输入**: 修改URL、payload、特征字符串
- **输出**: 逐步爆出数据

```python
# 修改配置
url = 'http://target/select-waf.php'
dic = string.digits + string.ascii_lowercase + '-{}_'
out = 'flag{'  # 已确定部分
payload = {'tableName': f"(table)where(condition)like'{out+k}%'"}
```

#### custom_param_blind_sqli.py
- **功能**: 自定义参数布尔盲注
- **使用场景**: 非标准SQL注入点
- **输入**: 自定义payload构建逻辑
- **输出**: 注入结果

---

## 使用方法

### 1. 脚本选择流程

```
解题时需要工具
    │
    ├─ 是否涉及RSA/密码学? → 查看MISC RSA脚本
    │
    ├─ 是否涉及图片隐写? → 查看MISC 图片处理脚本
    │
    ├─ 是否涉及PHP/WebShell? → 查看PHP目录
    │
    ├─ 是否涉及SQL注入? → 查看SQL目录
    │
    └─ 编码/数据处理? → 查看MISC 编码脚本
```

### 2. 路径配置

所有脚本在 Kali / Linux 下使用路径：
- 当前题目目录：输入、输出和临时结果的首选位置
- `/tmp/`：临时文件、PHP session 临时文件
- `/root/agent-work/`：CHYing-agent 的长期工作区

使用前优先通过命令行参数传入路径；如果脚本不支持参数，再根据当前题目目录修改路径变量。

### 3. 依赖安装

```bash
# Python依赖
pip install pycryptodome Pillow opencv-python numpy requests sympy gmpy2

# PHP环境
# 需要PHP 7.0+环境运行PHP脚本
```

### 4. 与其他CTF skill的集成

- **ctf-crypto**: RSA脚本配合密码学知识使用
- **ctf-forensics**: 图片处理脚本用于隐写分析
- **ctf-web**: WebShell和SQL注入脚本用于Web题目
- **ctf-misc**: 编码脚本配合杂项解题

---

## 快速参考

| 题目类型 | 推荐脚本 |
|---------|---------|
| RSA解密 | rsa_decrypt.py |
| RSA共模 | rsa_common_modulus.py |
| 低解密指数 | low_decryption_exponent.py |
| 图片块交换 | image_matrix_transpose.py |
| PNG宽高爆破 | image_dimension_bf1.py |
| 双图盲水印 | blind_watermark/bwmforpy3.py |
| 布尔盲注 | boolean_blind_sqli.py |
| 条件竞争 | race_condition.py |
| 图片马 | image_shell_generator.php |
| 反序列化 | unserialize_encoding.php |

---

## 注意事项

1. **使用范围**: 这些脚本仅用于当前 CTF 题目和授权练习
2. **路径配置**: 使用前务必修改脚本中的文件路径
3. **依赖环境**: 确保Python 3.8+和PHP 7.0+环境可用
4. **编码问题**: 涉及中文时请确保文件编码为UTF-8
