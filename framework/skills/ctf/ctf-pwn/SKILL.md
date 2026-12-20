---
name: ctf-pwn
description: Provides binary exploitation techniques for CTF challenges. Use when you already have a vulnerable native target or service and need to turn memory corruption or low-level primitives into code execution or privilege escalation, such as buffer overflows, format strings, heap bugs, ROP, ret2libc, shellcode, kernel exploitation, seccomp bypass, sandbox escape, or Windows/Linux exploit chains. Do not use it when the main blocker is understanding what the binary does; use reverse engineering first. Do not use it for pure web bugs, disk or packet forensics, or standalone crypto/math challenges.
license: MIT
compatibility: Requires filesystem-based agent with Python 3 and internet access for tool installation. Windows-compatible commands provided.
allowed-tools: Bash Read Write Edit Glob Grep Task WebFetch WebSearch astrbot_execute_shell astrbot_execute_python
metadata:
  user-invocable: "false"
---

# CTF Binary Exploitation (Pwn)
## Kali / CHYing-agent Usage

When this skill is used inside CHYing-agent on Kali Linux:
- Prefer bash, python3, apt, and native Kali tools.
- Translate Windows/PowerShell examples to Linux equivalents before execution.
- Treat the current challenge workdir under /root/agent-work/ctf/ as the default input/output directory.
- Use /tmp/ for temporary files.
- If a referenced tool is unavailable, install the Linux package or use an equivalent Kali tool.

## Problem-Solving Strategy

**IMPORTANT: Follow this workflow for every problem, not just the technique that worked last time.**

### Step 1: Similarity Check (Do First!)

Before diving into any technique, ask yourself:
- **Is this problem similar to one I solved before?**
- If YES → Try the previous solution method first
- If NO → Follow the standard workflow below

### Step 2: Standard Workflow (Strict Adherence!)

After trying a previous method (if applicable):
1. **静态分析优先**: 分析二进制文件结构、保护机制、关键函数
2. **识别漏洞**: 找到漏洞点（溢出、格式化字符串、UAF 等）
3. **构造利用**: 根据漏洞类型选择合适的利用技术
4. **验证测试**: 测试 exploit 是否成功

### Step 3: Exploitation Priority Order

**按优先级尝试（不要停留在一种技术）：**
1. 检查保护机制 (checksec)
2. 寻找漏洞函数 (溢出、格式化字符串、UAF)
3. 选择利用技术 (ret2libc, ROP, shellcode)
4. 绕过保护 (canary bypass, PIE bypass)

### Step 4: When to Pivot

- If you do not yet understand what the binary does → Switch to `/ctf-reverse`
- If the service is really a restricted shell/jail → Switch to `/ctf-misc`
- If the exploit path depends on web endpoint → Switch to `/ctf-web`
- If the vulnerability requires breaking crypto → Switch to `/ctf-crypto`

---

Quick reference for binary exploitation (pwn) CTF challenges. Each technique has a one-liner here; see supporting files for full details.

## Prerequisites

**Python packages (all platforms):**
```powershell
pip install pwntools ropper ROPgadget
```

**Windows (Chocolatey):**
```powershell
choco install ghidra x64dbg python3 -y
```

**Windows Subsystem for Linux (WSL) - 强烈建议安装以获得完整功能:**
```powershell
wsl --install
# 在 WSL 终端中执行:
sudo apt update && sudo apt install gdb binutils
```

**Ruby gems (WSL):**
```bash
gem install one_gadget seccomp-tools
```

**Manual install:**
- pwndbg - WSL: [GitHub](https://github.com/pwndbg/pwndbg)
- checksec - 包含在 pwntools 中

## Additional Resources

- [overflow-basics.md](overflow-basics.md) - Stack/global buffer overflow, ret2win, canary bypass, canary byte-by-byte brute force on forking servers, struct pointer overwrite, signed integer bypass, hidden gadgets, stride-based OOB read leak, parser stack overflow via unchecked memcpy length with callee-saved register restoration
- [rop-and-shellcode.md](rop-and-shellcode.md) - Core ROP chains (ret2libc, syscall ROP, rdx control, shell interaction), ret2csu, bad character XOR bypass, exotic x86 gadgets (BEXTR/XLAT/STOSB/PEXT), stack pivot via xchg rax,esp, sprintf() gadget chaining for bad character bypass, canary XOR epilogue as RDX zeroing gadget, stub_execveat syscall as execve alternative via read() return value
- [rop-advanced.md](rop-advanced.md) - Advanced ROP techniques: double stack pivot to BSS via leave;ret, SROP (Sigreturn-Oriented Programming) with UTF-8 constraints, seccomp bypass, RETF architecture switch (x64-x32) for seccomp bypass, shellcode with input reversal, .fini_array hijack, ret2vdso, pwntools template, x32 ABI syscall aliasing for seccomp bypass, time-based blind shellcode exfiltration
- [format-string.md](format-string.md) - Format string exploitation (leaks, GOT overwrite, blind pwn, filter bypass, canary leak, __free_hook, .rela.plt patching, saved EBP overwrite for .bss pivot, argv[0] overwrite for stack smash info leak, .fini_array loop for multi-stage exploitation, __printf_chk bypass with sequential %p, single-call leak + GOT overwrite, ROT13-encoded format string exploit through input transformation)
- [advanced.md](advanced.md) - Seccomp advanced techniques, UAF, JIT, esoteric GOT, heap overlap via base conversion, tree data structure stack underallocation, ret2dlresolve, kernel exploitation (basic)
- [heap-techniques.md](heap-techniques.md) - House of Apple 2 (+ setcontext SUID variant), House of Einherjar, House of Orange/Spirit/Lore/Force, heap grooming, custom allocators (nginx, talloc), classic unlink, musl libc heap (meta pointer + atexit hijack), tcache stashing unlink attack, UAF vtable pointer encoding shell argument, fastbin stdout vtable two-stage hijack
- [advanced-exploits.md](advanced-exploits.md) - Advanced exploit techniques (part 1): VM signed comparison, BF JIT shellcode, type confusion, off-by-one index corruption, DNS overflow, ASAN shadow memory, format string with encoding constraints, custom canary preservation, signed integer bypass, canary-aware partial overflow, CSV injection, MD5 preimage gadgets, VM GC UAF slab reuse, path traversal sanitizer bypass, FSOP + seccomp bypass via openat/mmap/write
- [advanced-exploits-2.md](advanced-exploits-2.md) - Advanced exploit techniques (part 2): bytecode validator bypass via self-modification, io_uring UAF with SQE injection, integer truncation int32->int16, GC null-reference cascading corruption, leakless libc via multi-fgets stdout FILE overwrite, signed/unsigned char underflow heap overflow, XOR keystream brute-force write primitive, tcache pointer decryption heap leak, unsorted bin promotion via forged chunk size, FSOP stdout TLS leak, TLS destructor hijack via __call_tls_dtors, custom shadow stack pointer overflow bypass, signed int overflow negative OOB heap write, XSS-to-binary pwn bridge
- [advanced-exploits-4.md](advanced-exploits-4.md) - Advanced exploit techniques (part 4): Windows SEH overwrite + pushad VirtualAlloc ROP, IAT-relative resolution, detached process shell stability, SeDebugPrivilege SYSTEM escalation, ARM buffer overflow with Thumb shellcode, Forth interpreter system word exploitation, GF(2) Gaussian elimination for multi-pass tcache poisoning, single-bit-flip exploitation primitive (mprotect + iterative code patching), Game of Life shellcode evolution via still-lifes, UAF via menu-driven strdup/free ordering, Windows CFG bypass via system() as valid call target, neural network output as function pointer index OOB, shellcode unique-byte limit bypass via counter overflow
- [advanced-exploits-3.md](advanced-exploits-3.md) - Advanced exploit techniques (part 3): stack variable overlap / carry corruption OOB, 1-byte overflow via 8-bit loop counter, game AI arithmetic mean OOB read, arbitrary read/write GOT overwrite to shell, stack leak via __environ + memcpy overflow, JIT sandbox escape via uint16 jump truncation, DNS compression pointer stack overflow with multi-question ROP, ELF code signing bypass via program header manipulation, game level format signed/unsigned coordinate mismatch, file descriptor inheritance via missing O_CLOEXEC, sign extension integer underflow in metadata parsing, ROP chain construction with read-only primitive, 4-byte shellcode with timing side-channel via persistent registers, CRC oracle as arbitrary read, UTF-8 case conversion buffer overflow
- [sandbox-escape.md](sandbox-escape.md) - Custom VM exploitation, FUSE/CUSE devices, busybox/restricted shell, shell tricks, process_vm_readv sandbox bypass, named pipe file size bypass, CPU emulator print opcode Python eval injection (cross-references ctf-misc/pyjails.md for Python jail techniques)
- [kernel.md](kernel.md) - Linux kernel exploitation fundamentals: environment setup, QEMU debug, heap spray structures (tty_struct, poll_list, user_key_payload, seq_operations), kernel stack overflow, canary leak, privilege escalation (ret2usr, kernel ROP), modprobe_path overwrite, core_pattern overwrite, kmalloc size mismatch heap overflow + struct file f_op corruption
- [kernel-techniques.md](kernel-techniques.md) - Kernel exploitation techniques: tty_struct kROP (fake vtable + stack pivot), AAW via ioctl register control, userfaultfd race stabilization, SLUB allocator internals (freelist hardening/obfuscation), leak via kernel panic, MADV_DONTNEED race window extension (DiceCTF 2026), cross-cache CPU-split attack (DiceCTF 2026), PTE overlap file write (DiceCTF 2026), addr_limit bypass via failed file open for kernel memory read/write
- [kernel-bypass.md](kernel-bypass.md) - Kernel protection bypass: KASLR/FGKASLR bypass (__ksymtab), KPTI bypass (swapgs trampoline, signal handler, modprobe_path/core_pattern via ROP), SMEP/SMAP bypass, GDB kernel module debugging, initramfs/virtio-9p workflow, exploit templates, exploit delivery
- [field-notes.md](field-notes.md) - Detailed pwn notes: heap exploitation quick reference, additional exploit notes, useful commands

---

## When to Pivot

- If you do not yet understand what the binary does, switch to `/ctf-reverse` before trying to exploit it.
- If the service is really a restricted shell, encoding puzzle, or sandbox language challenge, switch to `/ctf-misc`.
- If the exploit path depends on a web endpoint, session bug, or upload primitive more than memory corruption, switch to `/ctf-web`.
- If the vulnerability requires breaking a cryptographic primitive before exploitation, switch to `/ctf-crypto`.

## Quick Start Commands

**Windows:**

```powershell
# Python 包检测
python -c "from pwn import *; print('pwntools OK')"

# 使用 Ghidra/x64dbg 进行分析
# Ghidra: GUI 工具，支持自动分析
# x64dbg: 动态调试

# 查找 gadgets
ROPgadget --binary binary.exe  # 需要 WSL
ropper -f binary.exe --search "pop rdi"  # 需要 WSL
```

**WSL (推荐):**

```bash
# Binary analysis
checksec --file=binary
file binary
readelf -h binary

# Find gadgets
ROPgadget --binary binary | grep "pop rdi"
ropper -f binary --search "pop rdi"
one_gadget /lib/x86_64-linux-gnu/libc.so.6

# Debug
gdb -q binary -ex 'start' -ex 'checksec'

# Pattern for offset finding
python3 -c "from pwn import *; print(cyclic(200))"
python3 -c "from pwn import *; print(cyclic_find(0x61616168))"
```

## Source Code Red Flags

- Threading/pthread -> race conditions
- usleep()/sleep() -> timing windows
- Global variables in multiple threads -> TOCTOU

## Common Vulnerabilities

- Buffer overflow: `gets()`, `scanf("%s")`, `strcpy()`
- Format string: `printf(user_input)`
- Integer overflow, UAF, race conditions

## Protection Implications for Exploit Strategy

| Protection | Status | Implication |
|-----------|--------|-------------|
| PIE | Disabled | All addresses (GOT, PLT, functions) are fixed - direct overwrites work |
| RELRO | Partial | GOT is writable - GOT overwrite attacks possible |
| RELRO | Full | GOT is read-only - need alternative targets (hooks, vtables, return addr) |
| NX | Enabled | Can't execute shellcode on stack/heap - use ROP or ret2win |
| Canary | Present | Stack smash detected - need leak or avoid stack overflow (use heap) |

**Quick decision tree:**
- Partial RELRO + No PIE -> GOT overwrite (easiest, use fixed addresses)
- Full RELRO -> target __free_hook, __malloc_hook (glibc < 2.34), or return addresses
- Stack canary present -> prefer heap-based attacks or leak canary first

## Stack Buffer Overflow

1. Find offset: `cyclic 200` then `cyclic -l <value>`
2. Check protections: `checksec --file=binary`
3. No PIE + No canary = direct ROP
4. Canary leak via format string or partial overwrite
5. Canary brute-force byte-by-byte on forking servers (7*256 attempts max)

**ret2win with magic value:** Overflow -> ret (alignment) -> pop rdi; ret -> magic -> win(). **Stack alignment:** SIGSEGV in movaps = add extra ret gadget. **Offset:** buffer at rbp - N, return at rbp + 8, total = N + 8. **Input filtering:** assert payload avoids memmem() banned strings. **Gadgets:** ROPgadget --binary binary | grep "pop rdi", or pwntools ROP() for hidden gadgets in CMP immediates. See [overflow-basics.md](overflow-basics.md) for full exploit code.

## Deep-Dive Notes

Use [field-notes.md](field-notes.md) once you have confirmed the challenge is truly exploitation-heavy.

- Heap and allocator notes: House of Apple, tcache, unsafe unlink, talloc, UAF, FSOP
- Advanced exploit notes: seccomp bypass, ret2vdso, io_uring, integer truncation, ASAN, timing oracles
- Sandbox and hybrid notes: pyjail crossover, busybox escapes, custom VMs, shell tricks, path sanitizers
- Kernel and Windows notes: kernel playbooks, SEH, CFG bypass, privilege escalation
- Historical case notes: older but still reusable CTF exploit patterns

## Windows Pwn 工具链

### 推荐安装

| 工具 | 下载地址 | 用途 |
|------|----------|------|
| Ghidra | https://ghidra-sre.org/ | 逆向分析、找 gadgets |
| x64dbg | https://x64dbg.com/ | 动态调试 |
| WinDbg | Microsoft Store | 内核调试 |
| Python + pwntools | `pip install pwntools` | 编写 exploit |
| WSL | `wsl --install` | 完整 Linux 工具链 |

### WSL 强烈推荐

Windows 原生缺少很多 pwn 工具，建议安装 WSL:

```powershell
wsl --install
# 在 WSL 中安装工具
sudo apt update && sudo apt install -y \
    gdb \
    binutils \
    ruby \
    python3-pip \
    checksec
gem install one_gadget seccomp-tools
pip3 install pwntools ropper ROPgadget
```

### Windows Exploit 开发工作流

1. **分析**: Ghidra/x64dbg 静态分析二进制文件
2. **找漏洞**: 识别溢出、格式化字符串等漏洞点
3. **构造 payload**: Python + pwntools 生成 payload
4. **调试**: x64dbg 或 WinDbg 附加进程
5. **验证**: 确认 exploit 成功执行

### PowerShell 快速检测 (基础)

```powershell
# 检查文件是否是 PE
Get-Content -Path "binary.exe" -Encoding Byte -TotalCount 2

# 如果是 MZ (0x4D 0x5A)，则是 Windows 可执行文件
$bytes = [System.IO.File]::ReadAllBytes("binary.exe")
if ($bytes[0] -eq 0x4D -and $bytes[1] -eq 0x5A) {
    Write-Host "[+] PE file detected"
}
```