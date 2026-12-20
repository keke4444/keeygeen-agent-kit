---
name: ctf-misc
description: Provides miscellaneous CTF challenge techniques for problems that do not cleanly fit the main categories. Use for encoding puzzles, pyjails, bash jails, RF/SDR, DNS oddities, unicode tricks, esoteric languages, QR or audio puzzles, constraint solving, game theory, unusual sandbox escapes, and hybrid logic puzzles. Prefer a more specific skill first when the challenge is mainly web, pwn, reverse, forensics, malware, OSINT, or crypto. Treat this as the fallback skill for genuine cross-category or edge-case challenges, not the default starting point.
license: MIT
compatibility: Requires filesystem-based agent with Python 3 and internet access for tool installation. Windows-compatible commands provided.
allowed-tools: Bash Read Write Edit Glob Grep Task WebFetch WebSearch Skill astrbot_execute_shell astrbot_execute_python
metadata:
  user-invocable: "false"
---

# CTF Miscellaneous
## Kali / CHYing-agent Usage

When this skill is used inside CHYing-agent on Kali Linux:
- Prefer bash, python3, apt, and native Kali tools.
- Translate Windows/PowerShell examples to Linux equivalents before execution.
- Treat the current challenge workdir under /root/agent-work/ctf/ as the default input/output directory.
- Use /tmp/ for temporary files.

## Flag First

No verified key lead yet: keep 2-3 evidence-backed candidate routes and use preprocessing plus low-cost focused tests to distinguish them.

Treat a clue as `hypothesis`, `supported`, `key_lead`, or `dead_end`. Only a current-instance, reproducible `key_lead`—such as recovered readable content, a confirmed source-code entry point, confirmed vulnerability, shell/RCE, permission boundary, or stable decoding field—should narrow the work to the flag path. Weak OCR, filenames, tool guesses, and one-off decoder output remain candidates. While pursuing a `key_lead`, run any adjacent checks needed to complete the same chain; return to broader candidates only after the advisor updates the route.
- If a referenced tool is unavailable, install the Linux package or use an equivalent Kali tool.

## Problem-Solving Strategy

Use this as an adaptive baseline rather than a mandatory sequence. Current evidence decides which checks are useful.

### Step 1: Current-Evidence Triage

Before choosing a technique:
- Confirm the real file/service type, current inputs, and strongest current-instance evidence.
- Record up to 2-3 candidate explanations and the cheapest test that separates them.
- Search historical cards only after a verified key lead supplies concrete matching traits; a matching card is a route hint, not current-challenge evidence.

### Step 2: Adaptive Baseline

Run only the baseline checks relevant to the current evidence:
1. **识别类型**: 判断是编码题、jail 题、音频题还是其他类型
2. **基础检查**: 搜索字符串、查看元数据、检查文件结构
3. **针对性攻击**: 根据类型选择合适的工具和方法
4. **交叉验证**: 没有 `key_lead` 时，对候选路线做低成本区分实验；不要求把所有方法完整跑一遍

### Step 3: Problem Type Priority

**常见类型优先级：**
1. 编码类 → CyberChef, base64/hex decode, 频率分析
2. Jail 类 → 找沙盒逃逸方法, Python/Bash 限制绕过
3. 音频类或视频内音轨 → 立即加载 `ctf-audio`，先跑音轨枚举、频谱/波形、声道差分、DTMF/Morse/FSK 与 WAV LSB 基线
4. 游戏类 → 状态分析, 自动化脚本, 逆向逻辑

### Step 4: When to Pivot

- If the puzzle is really about cryptography → Switch to `/ctf-crypto`
- If the challenge is a real binary exploit → Switch to `/ctf-pwn` or `/ctf-reverse`
- If the challenge involves file recovery/carving → Switch to `/ctf-forensics`
- For ML/AI techniques → Switch to `/ctf-ai-ml`

---

Quick reference for miscellaneous CTF challenges. Each technique has a one-liner here; see supporting files for full details.

## Prerequisites

**Python packages (all platforms):**
```powershell
pip install z3-solver pwntools Pillow numpy requests dnslib
```

**Windows (Chocolatey):**
```powershell
choco install ffmpeg python3 -y
```

**Windows Subsystem for Linux (WSL):**
```powershell
wsl --install
# 在 WSL 终端中执行:
sudo apt update && sudo apt install ffmpeg qrencode zbar-tools
```

**手动下载 (Windows):**
- CyberChef: https://gchq.github.io/CyberChef/ (在线工具，编码/加密全能)
- QRBart: https://github.com/xyzz/QRBaz (二维码工具)

## Additional Resources

- [pyjails.md](pyjails.md) - Python jail/sandbox escape techniques, quine context detection, restricted character repunit decomposition, func_globals module chain traversal, restricted charset number generation, class attribute persistence, f-string config injection via stored eval
- [bashjails.md](bashjails.md) - Bash jail/restricted shell escape techniques (WSL), HISTFILE file read trick, bash -v verbose mode, ctypes.sh direct C library calls
- [encodings.md](encodings.md) - Encodings, QR codes, esolangs, UTF-16 tricks, BCD encoding, multi-layer auto-decoding, indexed directory QR reassembly, multi-stage URL encoding chains
- [encodings-advanced.md](encodings-advanced.md) - Verilog/HDL, Gray code cyclic encoding, RTF custom tag extraction, SMS PDU decoding, multi-encoding sequential solvers, UTF-9, pixel binary encoding, hexadecimal Sudoku + QR assembly, TOPKEK, MaxiCode
- [rf-sdr.md](rf-sdr.md) - RF/SDR/IQ signal processing (QAM-16, carrier recovery, timing sync) - 需要 WSL/专用软件
- [dns.md](dns.md) - DNS exploitation (ECS spoofing, NSEC walking, IXFR, rebinding, tunneling)
- [games-and-vms.md](games-and-vms.md) - WASM patching, PyInstaller, marshal analysis, Python env RCE, Z3 (including boolean logic gate network SAT solving), floating-point precision exploitation, custom assembly language sandbox escape via Python MRO chain
- [games-and-vms-2.md](games-and-vms-2.md) - Cookie checkpoint game brute-forcing, Flask cookie game state leakage, WebSocket game manipulation, server time-only validation bypass, De Bruijn sequence, Brainfuck instrumentation, WASM linear memory manipulation
- [games-and-vms-3.md](games-and-vms-3.md) - memfd_create packed binaries, multi-phase crypto games with HMAC commitment-reveal and GF(256) Nim, emulator ROM-switching state preservation, Python marshal code injection, Benford's Law bypass, parallel connection oracle relay, nonogram solver pipelines, C code jail escape via emoji identifiers, BuildKit daemon build secret exploitation, Docker container escape, Levenshtein distance oracle attack, taint analysis bypass via type coercion, shredded document pixel-edge reassembly
- [linux-privesc.md](linux-privesc.md) - Sudo wildcard parameter injection (WSL), crafted pcap for sudoers.d, PostgreSQL COPY TO PROGRAM RCE, NFS share exploitation, PaperCut Print Deploy privesc, Zabbix admin password reset via MySQL, WinSSHTerm credential decryption
- [ctfd-navigation.md](ctfd-navigation.md) - CTFd platform API navigation without browser: detection, token auth, challenge listing, file download, flag submission, scoreboard, hints, notifications, Python client class

---

## When to Pivot

- If the puzzle is actually centered on cryptography or number theory, switch to `/ctf-crypto`.
- If the challenge is a real binary exploit instead of a jail, toy VM, or encoding problem, switch to `/ctf-pwn` or `/ctf-reverse`.
- If the input is mostly files, images, audio, or packet captures that need recovery work first, switch to `/ctf-forensics`.
- For ML/AI techniques (model attacks, adversarial examples, LLM jailbreaking), see `/ctf-ai-ml`.

## Quick Start Commands

**Windows:**

```powershell
# File identification
# 使用 PowerShell 检查文件类型
Get-Content -Path mystery_file -Encoding Byte -TotalCount 16

# 搜索字符串
findstr /S /I "flag" .

# Python 导入检测
python -c "import z3; print('z3 OK')"
python -c "import pwn; print('pwntools OK')"
```

**WSL:**

```bash
# 如果有 WSL
file mystery_file
xxd mystery_file | head -5
python3 -c "import magic; print(magic.from_file('mystery_file'))"
```

## General Tips

- Read all provided files carefully
- Check file metadata, hidden content, encoding
- Power Automate scripts may hide API calls
- Use binary search when guessing multiple answers

## Common Encodings

**Windows PowerShell:**

```powershell
# Base64 解码
$decoded = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("base64string"))

# Base32 (A-Z2-7=)
# 建议使用 CyberChef 在线工具

# Hex 转文本
$hex = "68656c6c6f"
$bytes = @()
for ($i = 0; $i -lt $hex.Length; $i += 2) {
    $bytes += [byte]([convert]::ToInt32($hex.Substring($i, 2), 16))
}
$text = [System.Text.Encoding]::ASCII.GetString($bytes)

# ROT13 - 建议使用 CyberChef
```

**CyberChef (推荐):**
- https://gchq.github.io/CyberChef/
- 支持: Base64, Hex, ROT13, URL编码, XOR, 等等

## Archive Extraction

**Windows:**

```powershell
# ZIP 文件
Expand-Archive -Path archive.zip -DestinationPath extracted

# 所有格式 (7z)
7z x archive.7z -o.\extracted\
7z x archive.tar.gz -o.\extracted\

# 检查嵌套压缩包
7z l archive.zip
```

**WSL:**

```bash
tar -xzf archive.tar.gz
tar -xjf archive.tar.bz2
tar -xJf archive.tar.xz
```

## QR Codes

**Windows:**

```powershell
# 使用 Python 检测
pip install pyzbar
python -c "from pyzbar.pyzbar import decode; from PIL import Image; print(decode(Image.open('qr.png')))"

# 建议使用 CyberChef 在线解码
```

**WSL:**

```bash
zbarimg qrcode.png       # Decode
qrencode -o out.png "data"
```

## Audio Challenges

**Windows:**

```powershell
# 使用 Python 进行频谱分析
pip install scipy matplotlib numpy
# Python 脚本进行 FFT 分析
```

**WSL:**

```bash
sox audio.wav -n spectrogram  # 频谱图
qsstv                          # SSTV 解码
```

## pwntools Interaction

**Windows (PowerShell):**

```powershell
python
>>> from pwn import *
>>> r = remote('host', port)
>>> r.recvuntil(b'prompt: ')
>>> r.sendline(b'answer')
>>> r.interactive()
```

## Python Jail Quick Reference

- **Oracle pattern:** L() = length, Q(i,x) = compare, S(guess) = submit. Linear or binary search.
- **Walrus bypass:** (abcdef := "new_chars") reassigns constraint vars
- **Decorator bypass:** @__import__ + @func.__class__.__dict__[__name__.__name__].__get__ for no-call, no-quotes escape
- **String join:** open(''.join(['fl','ag.txt'])).read() when + is blocked

See [pyjails.md](pyjails.md) for full techniques.

## Z3 / Constraint Solving

**Windows:**

```powershell
python -c "from z3 import *; x=BitVec('x',32); s=Solver(); s.add(x^0xdead==0xbeef); s.check(); print(s.model())"
```

## Hash Identification

MD5: `0x67452301` | SHA-256: `0x6a09e667` | MurmurHash64A: `0xC6A4A7935BD1E995`

## SHA-256 Length Extension Attack

MAC = SHA256(SECRET || msg) with known msg/hash -> forge valid MAC via hlextend. Vulnerable: SHA-256, MD5, SHA-1. NOT: HMAC, SHA-3.

**Windows:**

```powershell
pip install hlextend
python
>>> import hlextend
>>> sha = hlextend.new('sha256')
>>> new_data = sha.extend(b'extension', b'original_message', len_secret, known_hash_hex)
```

## Useful One-Liners

**Windows:**

```powershell
# 搜索 flag
findstr /S /I /M "flag{" .

# 字符串提取
Get-Content file.bin -Encoding Byte | ForEach-Object { [char]$_ } | Out-String

# Python 计算
python -c "print(int('deadbeef', 16))"
```

**WSL:**

```bash
grep -rn "flag{" .
strings file | grep -i flag
python3 -c "print(int('deadbeef', 16))"
```

## CTFd Platform Navigation (No Browser)

Detect CTFd and interact via API. Ask the user for their API token (CTFd Settings > Access Tokens).

**Windows (PowerShell):**

```powershell
# 检测 CTFd
Invoke-WebRequest -Uri "https://ctf.example.com/api/v1/" | Select-Object -First 5

# 获取挑战列表
$headers = @{ "Authorization" = "Token $CTF_TOKEN" }
Invoke-RestMethod -Uri "https://ctf.example.com/api/v1/challenges" -Headers $headers
```

## Windows MISC 工具推荐

### 编码/加密工具
| 工具 | 下载地址 | 说明 |
|------|----------|------|
| CyberChef | https://gchq.github.io/CyberChef/ | 在线瑞士军刀 |
| CyberChef 离线版 | GitHub 下载 | 可离线使用 |

### 图片/隐写工具
| 工具 | 下载地址 | 说明 |
|------|----------|------|
| QuickStego | http://www.quickstego.com/ | 简单 LSB 隐写 |
| OpenStego | https://www.openstego.com/ | 开源隐写工具 |
| StegSolve | 需要 Java | 多功能隐写分析 |

### Python 环境
```powershell
pip install z3-solver Pillow numpy requests pycryptodome pyzbar
```
