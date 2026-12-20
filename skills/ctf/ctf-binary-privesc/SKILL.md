---
name: ctf-binary-privesc
description: CTF 二进制/内核/沙箱提权 skill。用于题目明确是 pwn、reverse、kernel、sandbox、SUID 程序漏洞、seccomp、容器沙箱逃逸、二进制输入漏洞或需要反汇编/调试 helper 才能提权读 flag 的场景；不要用于普通 Web 题里的 /readflag 执行失败诊断。
---

# CTF Binary Privilege Escalation

这是二进制或内核方向的提权，不是 Web 题读 flag 的默认路线。

## 触发条件

满足下面至少一项才使用：

- 题目分类是 Pwn/Reverse/Kernel/Sandbox。
- 附件给了 SUID 程序、内核模块、rootfs、启动脚本、seccomp 策略、qemu 环境。
- helper 明确接受用户输入并出现崩溃、越界、格式化字符串、命令注入、路径劫持等漏洞信号。
- Web 链已经证明不可行，且 helper 本身的逻辑漏洞是唯一剩余强线索。

如果只是 Web 题里看见 `/readflag` 是 ELF，不满足触发条件。

## 基本流程

```bash
file ./target
checksec --file=./target 2>/dev/null || true
strings -a ./target | head -80
readelf -a ./target | head -120
```

按证据选择：

- 参数/环境变量敏感：优先跑最小输入实验。
- 崩溃或内存破坏：进入 pwn 调试、gdb、pwntools。
- 逻辑校验：进入 reverse，反编译/反汇编后写求解脚本。
- 内核/沙箱：读取启动脚本、内核版本、seccomp、挂载和设备暴露。

## 边界

- 不要把普通 `/readflag` 误当作默认逆向题。
- 不要为了“完整理解 helper”而延迟已经可行的读 flag 动作。
- 如果二进制分析没有直接推动读 flag，及时回到原主线。

## 输出要求

给出二进制证据、漏洞假设、最短验证动作和回退条件。
