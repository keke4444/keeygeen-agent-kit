---
name: ctf-forensics
description: Provides digital forensics and signal analysis techniques for CTF challenges. Use when analyzing disk images, memory dumps, event logs, network captures, cryptocurrency transactions, steganography, PDF analysis, Windows registry, Volatility, PCAP, Docker images, coredumps, side-channel power traces, DTMF audio spectrograms, packet timing analysis, CD audio disc images, or recovering deleted files and credentials.
license: MIT
allowed-tools: Bash Read Write Edit Glob Grep Task WebFetch WebSearch astrbot_execute_shell astrbot_execute_python
metadata:
  user-invocable: "false"
---

# CTF Forensics & Blockchain
## Kali / CHYing-agent Usage

When this skill is used inside CHYing-agent on Kali Linux:
- Prefer bash, python3, apt, and native Kali tools.
- Translate Windows/PowerShell examples to Linux equivalents before execution.
- Treat the current challenge workdir under /root/agent-work/ctf/ as the default input/output directory.
- Use /tmp/ for temporary files.
- If a referenced tool is unavailable, install the Linux package or use an equivalent Kali tool.

## Problem-Solving Strategy

Use this workflow as an adaptive evidence checklist, not a mandatory order for every artifact.

### Step 1: Current Artifact Triage

- 先确认当前附件的真实格式、容器结构、时间范围和题目所求，不凭扩展名或上道题路线判断。
- 不要开局只按题名或分类搜索历史卡片；先从当前文件结构、元数据、日志、流量或镜像得到具体线索。
- 历史方法命中后也必须在当前附件复验，不能把旧题 flag、路径或提取结果当成当前事实。

### Step 2: Adaptive Workflow

After identifying the current artifact:
1. **建立候选路线**: 把线索标为 `hypothesis`、`supported`、`key_lead` 或 `dead_end`，没有 `key_lead` 时保留 2-3 条有证据的候选路线
2. **按证据选择提取**: 文件结构显示嵌套、尾随数据或容器时优先用 foremost/binwalk/7z；已有明确内存、流量、文件系统或编码线索时直接使用对应工具
3. **自动迭代分析**: 对有价值的提取物递归检查，并与原文件线索交叉验证，不等待用户确认
4. **逐步深入**: 低成本检查没有关键线索，或当前路线需要高级分析补齐时再深入

### Step 3: Image Steganography Guidance

针对图片隐写题，按当前证据选择路线：

```
原文件 → foremost/binwalk 提取 → 提取出新文件
    ↓
    ├── 新文件是图片 → 将新图片作为高价值候选并迭代分析
    │       ↓
    │       如果新图片上有 flag → 完成！
    │       如果新图片上没有 flag → 继续分析
    │
    └── 新文件不是图片 → 检查其他提取的文件
            ↓
            如果都没 flag → 结合原图结构决定高级技术
```

**关键原则**：
- **证据优先**：明显有效的提取物通常优先，但不要忽略原文件中已经确认的结构、像素或元数据证据
- **避免机械清单**：基础提取和高级分析的先后由当前文件证据决定
- **自动确认**：先用容器内确定性工具检查提取物；只有确实需要人工视觉判断时才提示用户

### Step 4: When to Pivot

- If low-cost relevant techniques produce no key lead, or advanced analysis is needed to verify the active route → Use advanced steganography techniques
- If embedded crypto is found → Switch to `/ctf-crypto`
- If malware behavior is detected → Switch to `/ctf-malware`

---

Quick reference for forensics CTF challenges. Each technique has a one-liner here; see supporting files for full details.

## Prerequisites

**Python packages (all platforms):**
```powershell
pip install volatility3 Pillow numpy matplotlib
```

**Windows (Chocolatey):**
```powershell
choco install exiftool 7zip wireshark python3 -y
```

**Windows Subsystem for Linux (WSL) - 建议安装以获得完整功能:**
```powershell
wsl --install
# 在 WSL 终端中执行:
sudo apt update && sudo apt install binwalk foremost sleuthkit testdisk
```

**Ruby gems (WSL):**
```bash
gem install zsteg
```

**手动下载 (Windows):**
- exiftool: https://exiftool.org/
- 7-Zip: https://www.7-zip.org/
- Ghidra: https://ghidra-sre.org/

## Generated Artifact Handling

- 将生成、提取和转换后的文件保留在当前题目工作目录，并由主攻手继续自动检查。
- 只记录与当前路线有关的文件路径、来源、哈希和分析结论，不把“生成文件”本身当作关键发现。
- 只有用户明确要求、平台需要手工上传，或自动工具无法完成必要的视觉/交互确认时，才把相关文件交给用户；不批量发送所有中间产物。

## Adaptive Multi-Round Analysis

取证分析应主动迭代，但由当前证据和路线价值决定深度，不要求穷尽所有可能性，也不因产生中间文件等待用户确认。

### 为什么必须这样做？

1. **CTF取证题通常是嵌套结构**：图片里藏压缩包 → 压缩包里藏图片 → 图片里藏音频 → 音频里藏密码
2. **用户无法预判分析深度**：用户不知道需要分析几轮才能得到flag
3. **避免反复沟通**：每轮都等用户确认会极大延长响应时间

### 主动分析工作流程

```
+-------------------------------------------------------------+
|  1. 接收文件                                                |
|     |                                                       |
|     v                                                       |
|  2. 提取文件 (7z/Expand-Archive/binwalk)                    |
|     |                                                       |
|     v                                                       |
|  3. 自动检查有价值的提取物并记录来源                           |
|     |                                                       |
|     v                                                       |
|  4. 分析每个文件（自动识别类型）                               |
|     +-- 图片 --> exiftool + zsteg/stegsolve                 |
|     +-- 压缩包 --> 解压并继续提取                            |
|     +-- 音频 --> 频谱分析 + DTMF解码                         |
|     +-- 文档 --> strings + 元数据检查                        |
|     |                                                       |
|     v                                                       |
|  5. 如果发现新文件 --> 回到步骤2继续提取                       |
|     |                                                       |
|     v                                                       |
|  6. 重复直到找到flag、路线成为dead_end或应由顾问换线           |
+-------------------------------------------------------------+
```

### 主动分析代码模板

```python
import os
import subprocess
import zipfile

def auto_analyze(file_path, depth=0, max_depth=10):
    """按当前证据递归分析有价值的提取物"""
    if depth > max_depth:
        print(f"[分析] 达到最大深度 {max_depth}，停止分析")
        return

    print(f"\n{'='*50}")
    print(f"[分析] 深度 {depth}: {file_path}")
    print(f"{'='*50}")

    # 1. 识别文件类型
    result = subprocess.run(['file', file_path], capture_output=True, text=True, shell=True)
    file_type = result.stdout.strip()
    print(f"[识别] 文件类型: {file_type}")

    # 2. 初始化输出目录
    base_name = os.path.splitext(os.path.basename(file_path))[0]
    output_dir = f"extracted_{base_name}_{depth}"
    os.makedirs(output_dir, exist_ok=True)

    found_flag = False

    # 3. 如果是压缩包且当前证据支持嵌套路线，使用 7z 解压
    if file_path.endswith(('.zip', '.rar', '.7z', '.tar', '.gz')):
        print(f"[解压] 检测到压缩包，正在解压...")
        try:
            subprocess.run(f'7z x "{file_path}" -o"{output_dir}" -y', shell=True)
            print(f"[解压] 完成，文件列表:")
            for f in os.listdir(output_dir):
                print(f"  - {f}")
        except Exception as e:
            print(f"[解压] 失败: {e}")

    # 4. 如果是图片，进行隐写分析
    elif file_path.endswith(('.png', '.jpg', '.jpeg', '.bmp', '.gif')):
        print(f"[图片] 进行隐写分析...")

        # 提取元数据
        try:
            result = subprocess.run(['exiftool', file_path], capture_output=True, text=True, shell=True)
            if 'flag' in result.stdout.lower() or 'Flag' in result.stdout:
                print(f"[发现] 元数据中可能包含flag!")
                print(result.stdout)
        except:
            pass

    # 5. 搜索flag关键词
    print(f"[搜索] 在文件中搜索flag...")
    try:
        result = subprocess.run(f'strings -a "{file_path}" | grep -i flag', capture_output=True, text=True, shell=True)
        if result.stdout.strip():
            print(f"  [可能] 在文件中发现关键字")
            if 'flag{' in result.stdout.lower():
                print(f"\n{'*'*50}")
                print(f"[成功] 找到flag相关内容!")
                print(f"{'*'*50}")
                found_flag = True
    except:
        pass

    # 6. 使用 7z 提取所有嵌入文件（通用方法）
    print(f"[7z] 使用7z提取所有嵌入文件...")
    sevenz_dir = os.path.join(output_dir, '7z_extracted')
    os.makedirs(sevenz_dir, exist_ok=True)
    subprocess.run(f'7z x "{file_path}" -o"{sevenz_dir}" -y', shell=True)

    # 7. 记录有价值的提取物，继续由主攻手检查
    extracted_files = []
    for root, dirs, files in os.walk(output_dir):
        for f in files:
            if f in ['audit.txt', 'metadata.txt', '.gitkeep']:
                continue
            fpath = os.path.join(root, f)
            extracted_files.append(fpath)
    print(f"[提取物] 记录 {len(extracted_files)} 个文件，按当前路线继续检查")

    # 8. 递归分析新发现的压缩包
    print(f"[递归] 检查是否有新的压缩包需要分析...")
    for root, dirs, files in os.walk(output_dir):
        for f in files:
            if f.endswith(('.zip', '.rar', '.7z', '.tar', '.gz')) and not found_flag:
                new_file = os.path.join(root, f)
                print(f"[递归] 发现新压缩包: {f}")
                auto_analyze(new_file, depth=depth+1, max_depth=max_depth)

    if not found_flag and depth == 0:
        print(f"\n[完成] 已完成所有分析，未找到flag。")
        print(f"[提示] 请检查上述输出，可能需要手动分析某些文件。")

# 使用示例
auto_analyze("suspicious_file.jpg")
```

### 关键原则

| 原则 | 说明 |
|------|------|
| **证据驱动** | 不等用户确认，但只执行与当前候选路线有关的分析 |
| **选择性递归** | 发现与当前路线有关的新文件后自动继续分析 |
| **本地留存** | 中间文件留在题目目录，确需人工判断时再交给用户 |
| **记录状态** | 打印当前分析进度，让用户了解情况 |
| **设置上限** | max_depth防止无限递归 |
| **并行分析** | 同一目录下的多个文件可以并行处理 |

### 常见分析路径

```
1. 图片类:
   图片 --> 7z/Extract --> 发现压缩包 --> 解压 --> 发现音频 --> 频谱分析 --> 找到flag

2. 文档类:
   PDF --> strings搜索 --> 发现隐藏对象 --> 提取 --> 发现ZIP --> 解压 --> 找到flag

3. 磁盘镜像:
   磁盘镜像 --> 使用7z/PeaZip提取 --> fls列出文件 --> 发现删除文件 --> 提取 --> 找到flag

4. 嵌套压缩包:
   文件 --> 7z提取 --> ZIP1 --> 解压 --> ZIP2 --> 解压 --> ... --> 找到flag
```

### 快速分析命令清单

**Kali/Linux 命令：**

```bash
file <file>
exiftool <file>
binwalk <file>
foremost -i <file> -o ./output/
strings -n 8 <file> | grep -i flag
7z x <archive> -o./extracted/ -y
```

## Additional Resources

- [3d-printing.md](3d-printing.md) - 3D printing forensics (PrusaSlicer binary G-code, QOIF, heatshrink)
- [windows.md](windows.md) - Windows forensics (registry, SAM, event logs, recycle bin, NTFS alternate data streams, USN journal, PowerShell history, Defender MPLog, WMI persistence, Amcache)
- [network.md](network.md) - Network forensics basics (tcpdump, TLS/SSL keylog decryption, TLS master key extraction from coredump, Wireshark, PCAP, port scanning, SMB3 decryption, 5G/NR protocols, WordPress recon, credentials, USB HID steno, BCD encoding, HTTP file upload exfiltration, split archive reassembly via timestamp ordering)
- [network-advanced.md](network-advanced.md) - Advanced network forensics (packet interval timing encoding, USB HID mouse/pen drawing recovery, NTLMv2 hash cracking, TCP flag covert channel, DNS last-byte steganography, DNS trailing byte binary encoding, multi-layer PCAP with XOR + ZIP and mDNS key, Brotli decompression bomb seam analysis, SMB RID recycling via LSARPC, Timeroasting MS-SNTP hash extraction)
- [disk-and-memory.md](disk-and-memory.md) - Core disk/memory forensics (Volatility, disk mounting/carving, VM/OVA/VMDK, VMware snapshots, GIMP raw memory dump visual inspection, coredumps, Windows KAPE triage, PowerShell ransomware, Android forensics, Docker container forensics, cloud storage forensics, BSON reconstruction, TrueCrypt/VeraCrypt mounting)
- [disk-advanced.md](disk-advanced.md) - Advanced disk and memory techniques (deleted partitions, ZFS forensics, GPT GUID encoding, VMDK sparse parsing, memory dump string carving, ransomware key recovery, WordPerfect macro XOR, minidump ISO 9660 recovery, APFS snapshot recovery, RAID 5 XOR recovery, HFS+ resource fork recovery, Kyoto Cabinet hash DB forensics, SQLite edit history reconstruction)
- [disk-recovery.md](disk-recovery.md) - Disk recovery and extraction patterns (LUKS master key recovery, PRNG timestamp seed brute-force, VBA macro binary recovery, FemtoZip decompression, XFS filesystem reconstruction, tar duplicate entry extraction, nested matryoshka filesystem extraction, anti-carving via null byte interleaving, BTRFS subvolume/snapshot recovery, FAT16 free space data recovery, FAT16 deleted file recovery via Sleuth Kit fls/icat, ext2 orphaned inode recovery via fsck, corrupted ZIP header repair)
- [steganography.md](steganography.md) - General steganography (binary border stego, PDF multi-layer stego, SVG keyframes, PNG reorder, file overlays, GIF frame diff Morse code, GZSteg + spammimic, spreadsheet frequency recovery, Kitty terminal graphics protocol decoding, ANSI escape sequence steganography, autostereogram solving, two-layer byte+line interleaving, multi-stream video container stego, progressive PNG layered XOR decryption, QR code reconstruction from curved reflection)
- [stego-image.md](stego-image.md) - Image-specific steganography (JPEG unused DQT table LSB, BMP bitplane QR extraction, image puzzle reassembly, F5 JPEG DCT ratio detection, PNG unused palette entry stego, QR code tile reconstruction, seed-based pixel permutation + multi-bitplane QR, JPEG thumbnail pixel-to-text mapping, conditional LSB with pixel filtering, JPEG slack space, nearest-neighbor interpolation stego, RGB parity steganography)
- [stego-advanced.md](stego-advanced.md) - Advanced steganography part 1: audio and signal techniques (FFT frequency domain, DTMF audio, SSTV+LSB, DotCode barcode, custom frequency dual-tone keypad, multi-track audio differential subtraction, cross-channel multi-bit LSB, audio FFT musical notes, audio metadata octal encoding, nested tar whitespace encoding, DeepSound audio stego with password cracking, audio waveform binary encoding, audio spectrogram hidden QR)
- [stego-advanced-2.md](stego-advanced-2.md) - Advanced steganography part 2: video, image transform, and format-specific techniques (video frame accumulation, reversed audio, video frame averaging, JPEG XL TOC permutation steganography, Arnold's Cat Map descrambling, high-resolution SSTV custom FM demodulation, MJPEG FFD9 trailing byte stego, EXIF zlib + Stegano pixel patterns, PDF xref covert channel, ANSI escape code stego, pixel-wise ECB deduplication)
- [linux-forensics.md](linux-forensics.md) - Linux/app forensics (log analysis, Docker image forensics, attack chains, browser credentials, Firefox history, TFTP, TLS weak RSA, USB audio, Git directory recovery, KeePass v4 cracking, Git reflog/fsck squash recovery, browser artifact analysis (Chrome/Chromium/Firefox history, cookies, downloads, local storage, session restore), corrupted git blob repair via byte brute-force, VBA macro Excel cell data to ELF binary extraction, Python in-memory source recovery via pyrasite)
- [signals-and-hardware.md](signals-and-hardware.md) - Hardware signal decoding with decode code (VGA frame parsing, HDMI TMDS symbol decode, DisplayPort 8b/10b + LFSR descrambler), Voyager Golden Record audio, Saleae Logic 2 UART decode, Flipper Zero .sub files, side-channel power analysis (DPA), keyboard acoustic side-channel, CD audio disc image steganography (CIRC de-interleaving + spiral rendering), caps-lock LED Morse code from video, Linux input_event keylogger dump parsing, serial UART from WAV audio, USB MIDI Launchpad grid reconstruction

---

## When to Pivot

- If you recover an encrypted blob and the hard part becomes RSA, AES, or lattice work, switch to `/ctf-crypto`.
- If the evidence really points to malware staging, beacon config extraction, or packed samples, switch to `/ctf-malware`.
- If the evidence shows an actual intrusion timeline, account/process persistence, WebShell, lateral movement, threat hunting, or APT chain, switch to `/ctf-incident-response`.
- If the artifact is mainly smart-contract state, transactions, or DeFi accounting, switch to `/ctf-web3`.
- If the artifact is a web app backup or API dump and the remaining problem is application logic, switch to `/ctf-web`.
- If the forensic evidence is really an encoding puzzle, steganography trick, or esoteric format rather than true forensics, switch to `/ctf-misc`.
- If you need to trace infrastructure, attribute actors, or investigate public records from forensic findings, switch to `/ctf-osint`.
- If the recovered artifact is a compiled binary or firmware that needs disassembly and analysis, switch to `/ctf-reverse`.

## Quick Start Commands

**Windows:**

```powershell
# File analysis
# 使用 PowerShell 或安装 Git for Windows 的 bash
file suspicious_file
exiftool suspicious_file     # Metadata (下载 exiftool.exe)
7z x suspicious_file -o.\extracted\   # Extract embedded files
findstr /I "flag" suspicious_file      # Search for flag
# 使用 7z 检查是否有多余文件
7z l suspicious_file

# Disk forensics (Windows)
# 使用 7z 或 PeaZip 提取磁盘镜像
7z x image.dd -o.\extracted\
# 使用 Volatility 3 (需要 Python)
python -m volatility3 -f memory.dmp windows.info

# Memory forensics (Volatility 3)
python -m volatility3 -f memory.dmp windows.pslist
python -m volatility3 -f memory.dmp windows.cmdline
```

**WSL (推荐):**

```bash
# 如果有 WSL，使用原生命令
file suspicious_file
exiftool suspicious_file
binwalk suspicious_file      # 嵌入文件检测
foremost -i suspicious_file -o extracted/  # 文件提取
strings -n 8 suspicious_file
```

## Steganography

**Windows:**

```powershell
# 使用 exiftool 检查元数据
exiftool image.jpg

# 使用 7z 检查是否嵌入文件
7z l image.jpg

# 使用 CyberChef (在线工具): https://gchq.github.io/CyberChef/
```

**WSL:**

```bash
# 需要 WSL 的工具
zsteg image.png              # PNG/BMP analysis
steghide extract -sf image.jpg  # 如果安装了 steghide
```

## PDF Analysis

**Windows:**

```powershell
exiftool document.pdf        # Metadata
# 提取文本 - 使用在线工具或 PowerShell
findstr /I "flag" document.pdf
# 使用 7z 检查嵌入文件
7z l document.pdf
```

## Disk / VM / Memory Forensics

**Windows:**

```powershell
# Disk images - 使用 7z 提取
7z x image.dd -o.\extracted\

# VM images (OVA/VMDK)
7z x disk.vmdk -o.\extracted\
tar -xvf machine.ova

# Memory (Volatility 3)
python -m volatility3 -f memory.dmp windows.pslist
python -m volatility3 -f memory.dmp windows.cmdline
python -m volatility3 -f memory.dmp windows.netscan

# String carving (PowerShell)
findstr /S /I /M "FLAG" memdump.bin
```

**WSL:**

```bash
# 使用 WSL 获得更完整的工具
fls -r image.dd
photorec image.dd
```

## Windows Event Logs (.evtx)

**Key Event IDs:**
- 1001 - Bugcheck/reboot
- 1102 - Audit log cleared
- 4720 - User account created
- 4781 - Account renamed

**RDP Session IDs (TerminalServices-LocalSessionManager):**
- 21 - Session logon succeeded
- 24 - Session disconnected
- 1149 - RDP auth succeeded

```powershell
# 使用 PowerShell 查看事件日志
Get-WinEvent -LogName Security | Where-Object {$_.Id -eq 4720}
```

## Windows Password Hashes

```powershell
# 使用 impacket (Python)
python -c "from impacket.examples.secretsdump import *; SAMHashes('SAM', LocalOperations('SYSTEM').getBootKey()).dump()"
```

## Common Encodings

**Windows:**

```powershell
# Base64 解码
[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("base64string"))

# Hex 转文本
$hex = "68656c6c6f"
[System.Text.Encoding]::ASCII.GetString(($hex -split '..' | ForEach-Object {[byte][char]('0x' + $_)}))
```

## Quick Tool Reference

**Windows 可用工具：**
| 工具 | 用途 | Windows 安装 |
|------|------|-------------|
| exiftool | 元数据提取 | 下载 exe |
| 7z | 压缩/解压 | 官网下载 |
| Python + volatility3 | 内存分析 | pip install |
| CyberChef | 编码/加密 | 浏览器在线 |
| PowerShell | 系统操作 | 内置 |
| findstr | 字符串搜索 | 内置 |

**推荐 Windows 工具：**
- PeaZip: https://peazip.github.io/ (开源压缩/解压，支持多种格式)
- CyberChef: https://gchq.github.io/CyberChef/ (瑞士军刀)
- HashMyFiles: https://www.nirsoft.net/utils/hash_my_files.html (哈希计算)
- WinHex: https://www.x-ways.net/winhex/ (十六进制编辑器)
