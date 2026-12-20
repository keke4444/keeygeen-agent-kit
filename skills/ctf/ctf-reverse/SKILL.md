---
name: ctf-reverse
description: Provides reverse engineering techniques for CTF challenges. Use when the main job is to understand how a compiled, obfuscated, packed, or virtualized target works before exploiting or solving it, including binaries, APKs, WASM, firmware, custom VMs, bytecode, game clients, malware-like loaders, and anti-debug or anti-analysis logic. Do not use it when the vulnerability is already understood and the remaining task is exploitation; use pwn instead. Do not use for pure web workflows, log or disk forensics, or standalone crypto problems unless reversing the implementation is the real blocker.
license: MIT
allowed-tools: Bash Read Write Edit Glob Grep Task WebFetch WebSearch astrbot_execute_shell astrbot_execute_python
metadata:
  user-invocable: "false"
---

# CTF Reverse Engineering
## Kali / CHYing-agent Usage

When this skill is used inside CHYing-agent on Kali Linux:
- Prefer bash, python3, apt, and native Kali tools.
- Translate Windows/PowerShell examples to Linux equivalents before execution.
- Treat the current challenge workdir under /root/agent-work/ctf/ as the default input/output directory.
- Use /tmp/ for temporary files.
- If a referenced tool is unavailable, install the Linux package or use an equivalent Kali tool.

## Problem-Solving Strategy

**IMPORTANT: Follow this workflow for every problem, not just the technique that worked last time.**

### Step 1: Current Artifact Triage

- 先确认当前文件格式、架构、保护、入口、运行依赖和题目要求，不凭题名套旧路线。
- 不要开局只按类别搜索历史卡片；先从当前 strings、导入、控制流、运行行为或错误信息得到具体线索。
- 历史方法命中后先做 1-3 个当前样本验证动作，不能复用旧题地址、偏移或 flag。

### Step 2: Standard Workflow (Strict Adherence!)

After triaging the current artifact:
1. **快速检查**: strings 搜索 flag，测试简单输入
2. **静态分析**: 分析二进制结构、控制流、字符串
3. **动态分析**: 使用 Frida/GDB/angr 进行动态调试或符号执行
4. **逐步深入**: 根据分析结果选择合适的深入分析方法

### Step 3: Analysis Priority Order

**按优先级尝试：**
1. strings/grep 快速搜索 flag 相关字符串
2. ltrace/strace 动态分析
3. Frida hook 关键函数
4. angr/Qiling 符号执行/仿真
5. Ghidra/radare2 静态分析

### Step 4: When to Pivot

- If you already understand the binary and need exploitation → Switch to `/ctf-pwn`
- If the challenge involves steganography/carving → Switch to `/ctf-forensics`
- If the binary implements crypto → Switch to `/ctf-crypto`
- If the binary is real malware → Switch to `/ctf-malware`

---

Quick reference for RE challenges. For detailed techniques, see supporting files.

## Prerequisites

**Python packages (all platforms):**
```powershell
pip install frida-tools angr qiling uncompyle6 capstone lief z3-solver
# For Python 3.9+ bytecode: build pycdc from source
git clone https://github.com/zrax/pycdc && cd pycdc && cmake . && make
```

**Windows (Chocolatey/Winget):**
```powershell
choco install ghidra x64dbg python3 -y
# 或下载安装:
# Ghidra: https://ghidra-sre.org/
# x64dbg: https://x64dbg.com/
```

**Windows Subsystem for Linux (WSL) - 建议安装以获得完整功能:**
```powershell
wsl --install
# 在 WSL 终端中执行:
sudo apt update && sudo apt install gdb radare2 binutils apktool upx
```

**macOS (Homebrew):**
```bash
brew install gdb radare2 binutils apktool upx ghidra
```

## Additional Resources

- [tools.md](tools.md) - Static analysis tools (GDB, Ghidra, radare2, IDA, Binary Ninja, dogbolt.org, RISC-V with Capstone, Unicorn emulation, Python bytecode, WASM, Android APK, .NET, packed binaries)
- [tools-dynamic.md](tools-dynamic.md) - Dynamic analysis tools: Frida (hooking, anti-debug bypass, memory scanning, Android/iOS), angr symbolic execution (path exploration, constraints, CFG), lldb (macOS/LLVM debugger), x64dbg (Windows), Qiling (cross-platform emulation with OS support), Triton (dynamic symbolic execution)
- [tools-advanced.md](tools-advanced.md) - Advanced tools: VMProtect/Themida analysis, binary diffing (BinDiff, Diaphora), deobfuscation frameworks (D-810, GOOMBA, Miasm), Rizin/Cutter, RetDec, custom VM bytecode lifting to LLVM IR, advanced GDB (Python scripting, conditional breakpoints, watchpoints, reverse debugging with rr, pwndbg/GEF), advanced Ghidra scripting, patching (Binary Ninja API, LIEF)
- [anti-analysis.md](anti-analysis.md) - Comprehensive anti-analysis: Linux anti-debug (ptrace, /proc, timing, signals, direct syscalls), Windows anti-debug (PEB, NtQueryInformationProcess, heap flags, TLS callbacks, HW/SW breakpoint detection, exception-based, thread hiding), anti-VM/sandbox (CPUID, MAC, timing, artifacts, resources), anti-DBI (Frida detection/bypass), code integrity/self-hashing, anti-disassembly (opaque predicates, junk bytes), MBA identification/simplification, SIGFPE signal handler side-channel via strace counting, call-less function chaining via stack frame manipulation, bypass strategies
- [patterns.md](patterns.md) - Foundational binary patterns: custom VMs, anti-debugging, nanomites, self-modifying code, XOR ciphers, mixed-mode stagers, LLVM obfuscation, S-box/keystream, SECCOMP/BPF, exception handlers, memory dumps, byte-wise transforms, x86-64 gotchas, signal-based exploration, malware anti-analysis, multi-stage shellcode, timing side-channel, multi-thread anti-debug with decoy + signal handler MBA, INT3 patch + coredump brute-force oracle, signal handler chain + LD_PRELOAD oracle
- [patterns-ctf.md](patterns-ctf.md) - Competition-specific patterns (Part 1): hidden emulator opcodes, LD_PRELOAD key extraction, SPN static extraction, image XOR smoothness, byte-at-a-time cipher, mathematical convergence bitmap, Windows PE XOR bitmap OCR, two-stage RC4+VM loaders, GBA ROM meet-in-the-middle, Sprague-Grundy game theory, kernel module maze solving, multi-threaded VM channels, backdoored shared library detection via string diffing, custom binfmt kernel module with RC4 flat binaries, hash-resolved imports / no-import ransomware, ELF section header corruption for anti-analysis
- [patterns-ctf-2.md](patterns-ctf-2.md) - Competition-specific patterns (Part 2): multi-layer self-decrypting brute-force, embedded ZIP+XOR license, stack string deobfuscation, prefix hash brute-force, CVP/LLL lattice for integer validation, decision tree function obfuscation, GF(2^8) Gaussian elimination, ROP chain obfuscation analysis (ROPfuscation)
- [patterns-ctf-3.md](patterns-ctf-3.md) - Competition-specific patterns (Part 3): Z3 single-line Python circuit, sliding window popcount, keyboard LED Morse code via ioctl, C++ destructor-hidden validation, syscall side-effect memory corruption, MFC dialog event handlers, VM sequential key-chain brute-force, Burrows-Wheeler transform inversion, OpenType font ligature exploitation, GLSL shader VM with self-modifying code, instruction counter as cryptographic state, batch crackme automation via objdump, fork+pipe+dead branch anti-analysis, TensorFlow DNN inversion via sigmoid layer inversion, BPF filter analysis via kernel JIT to x64 assembly
- [languages.md](languages.md) - Language-specific: Python bytecode & opcode remapping, Python version-specific bytecode, Pyarmor static unpack, DOS stubs, Unity IL2CPP, HarmonyOS HAP/ABC, Brainfuck/esolangs (+ BF character-by-character static analysis, BF side-channel read count oracle, BF comparison idiom detection), UEFI, transpilation to C, code coverage side-channel, OPAL functional reversing, non-bijective substitution, FRACTRAN program inversion
- [languages-platforms.md](languages-platforms.md) - Platform/framework-specific: Roblox place file analysis, Godot game asset extraction, Rust serde_json schema recovery, Android JNI RegisterNatives obfuscation, Android DEX runtime bytecode patching via /proc/self/maps, Android native .so loading bypass via new project, Frida Firebase Cloud Functions bypass, Verilog/hardware RE, prefix-by-prefix hash reversal, Ruby/Perl polyglot constraint satisfaction, Electron ASAR extraction + native binary analysis, Node.js npm runtime introspection
- [languages-compiled.md](languages-compiled.md) - Go binary reversing (GoReSym, goroutines, memory layout, channel ops, embed.FS, Go binary UUID patching for C2 enumeration), Rust binary reversing (demangling, Option/Result, Vec, panic strings), Swift binary reversing (demangling, protocol witness tables), Kotlin/JVM (coroutine state machines), Haskell GHC CMM intermediate language for recursive structure analysis, C++ (vtable reconstruction, RTTI, STL patterns)
- [platforms.md](platforms.md) - Platform-specific RE: macOS/iOS (Mach-O, code signing, Objective-C runtime, Swift, dyld, jailbreak bypass), embedded/IoT firmware (binwalk, UART/JTAG/SPI extraction, ARM/MIPS, RTOS), kernel drivers (Linux .ko, eBPF, Windows .sys), game engines (Unreal Engine, Unity, anti-cheat, Lua), automotive CAN bus
- [platforms-hardware.md](platforms-hardware.md) - Hardware and advanced architecture RE: HD44780 LCD controller GPIO reconstruction, RISC-V advanced (custom extensions, privileged modes, debugging), ARM64/AArch64 reversing and exploitation (calling convention, ROP gadgets, qemu-aarch64-static emulation)
- [field-notes.md](field-notes.md) - Quick reference notes: binary types, anti-debugging bypass, specialized patterns, CTF case notes

---

## When to Pivot

- If you already understand the binary and now need heap, ROP, or kernel exploitation, switch to `/ctf-pwn`.
- If the challenge is really about recovering deleted files, PCAP data, or disk artifacts, switch to `/ctf-forensics`.
- If the target is a web app and you are only reversing a small client-side helper script, switch to `/ctf-web`.
- If the binary implements a machine learning model and the challenge is about model attacks or adversarial inputs, switch to `/ctf-ai-ml`.
- If the reversed binary's core logic is a cryptographic algorithm or math problem, switch to `/ctf-crypto`.
- If the binary is a real malware sample with C2, packing, or evasion behavior, switch to `/ctf-malware`.
- If the main task is Android/iOS component analysis, small-program extraction, mobile API signing, certificate pinning, or app runtime instrumentation, switch to `/ctf-mobile`; stay here when native algorithms, packers, VMs, anti-debugging, or recovered bytecode are the blocker.
- If the challenge is a toy VM, encoding puzzle, or pyjail rather than a real binary, switch to `/ctf-misc`.

## Problem-Solving Workflow

1. **Start with strings extraction** - many easy challenges have plaintext flags
2. **Try ltrace/strace** - dynamic analysis often reveals flags without reversing (需要 WSL)
3. **Try Frida hooking** - hook strcmp/memcmp to capture expected values without reversing
4. **Try angr** - symbolic execution solves many flag-checkers automatically
5. **Try Qiling** - emulate foreign-arch binaries or bypass heavy anti-debug without artifacts
6. **Map control flow** before modifying execution
7. **Automate manual processes** via scripting (r2pipe, Frida, angr, Python)
8. **Validate assumptions** by comparing decompiler outputs (dogbolt.org for side-by-side)

## Quick Wins (Try First!)

**Windows:**

```powershell
# Plaintext flag extraction
findstr /S /I "flag" binary.exe
findstr /S /I "CTF" binary.exe

# Hex dump search (使用 PowerShell)
$bytes = [System.IO.File]::ReadAllBytes("binary.exe")
$bytes | ForEach-Object { $_.ToString("X2") } | Out-File -Encoding ascii hex.txt
findstr /I "flag" hex.txt

# 运行测试输入
.\binary.exe AAAA
echo test | .\binary.exe
```

**WSL:**

```bash
# 原生 Linux 命令
strings binary | grep -E "flag{|CTF{|pico"
strings binary | grep -iE "flag|secret|password"
rabin2 -z binary | grep -i "flag"
```

## Initial Analysis

**Windows:**

```powershell
# 查看文件类型
file binary.exe

# PE 文件分析 - 使用 PowerShell 或工具
# 导入 PowerShell 模块分析 PE
Import-Module .\pescan.ps1

# 查看入口点
(Get-Item binary.exe).VersionInfo | Format-List
```

**WSL:**

```bash
file binary
checksec --file=binary # Security features (for pwn)
```

## Quick Tool Reference

| 工具 | Windows | WSL/Linux | 用途 |
|------|---------|-----------|------|
| Ghidra | 下载安装 | apt install ghidra | 逆向工程框架 |
| x64dbg | 下载安装 | - | Windows 调试器 |
| radare2 | 需要 WSL | apt install radare2 | 命令行逆向工具 |
| IDA | 商业下载 | 商业下载 | 专业反编译器 |
| dnSpy | 下载安装 | - | .NET 反编译器 |
| Frida | pip install | pip install | 动态插桩 |
| angr | pip install | pip install | 符号执行 |
| strings | Git Bash | 内置 | 字符串提取 |
| PE-bear | 下载 | - | PE 文件分析 |

## GDB PIE Debugging

**Windows (使用 Ghidra 或 x64dbg):**

Ghidra 和 x64dbg 可以处理 PIE 二进制文件，自动解析重定位。

**WSL/GDB:**

```bash
gdb ./binary
start                    # Forces PIE base resolution
b *main+0xca            # Relative to main
run
```

## Common Encryption Patterns

- XOR with single byte - try all 256 values
- XOR with known plaintext (`flag{`, `CTF{`)
- RC4 with hardcoded key
- Custom permutation + XOR
- XOR with position index (`^ i` or `^ (i & 0xff)`) layered with a repeating key

## Deep-Dive Notes

Use [field-notes.md](field-notes.md) after the first round of triage when you know what kind of target you have.

- Target formats: Python bytecode, WASM, Android, Flutter, .NET, UPX, Tauri
- Technique notes: anti-debug bypass, VM analysis, x86-64 gotchas, iterative solvers, Unicorn, timing side channels
- Platform notes: Godot, Roblox, macOS/iOS, embedded firmware, kernel drivers, game engines, Swift, Kotlin, Go, Rust, D
- Case notes: modern CTF-specific reversing patterns and older classic challenge patterns

## Windows 逆向工具安装建议

### 必备工具
1. **Ghidra** - 免费开源逆向工程框架 https://ghidra-sre.org/
2. **x64dbg** - Windows 调试器 https://x64dbg.com/
3. **dnSpy** - .NET 反编译器 https://github.com/dnSpy/dnSpy
4. **PE-bear** - PE 文件分析 https://github.com/hasherezade/pe-bear
5. **CyberChef** - 编码/加密处理 https://gchq.github.io/CyberChef/

### 可选工具
6. **IDA Free** - 商业级反编译器 https://hex-rays.com/ida-free/
7. **Binary Ninja** - 反编译器 https://binary.ninja/
8. **Radare2** - 命令行工具 (需要 WSL) https://rada.re/
9. **GDB** - 调试器 (WSL) https://www.sourceware.org/gdb/

### Python 包
```powershell
pip install pwntools capstone ropper ROPgadget frida-tools angr lief z3-solver
```
