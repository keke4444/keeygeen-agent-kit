---
name: ctf-privesc
description: 兼容旧引用的 CTF 提权分流 skill。新任务应优先直接使用 ctf-web-privesc、ctf-linux-privesc 或 ctf-binary-privesc；只有旧提示词、历史日志或路由仍引用 ctf-privesc 时才使用本 skill，并立即按题型分流，不在这里展开提权细节。
---

# CTF Privilege Escalation Router

本 skill 只做兼容分流，不再承载具体提权手册。

## 直接分流

- Web 题 + `eval`、RCE、Web shell、PHP 后门、`disable_functions`、`open_basedir`、`LD_PRELOAD`、Imagick、`/readflag`、`/getflag`、本地 flag 权限不足 -> `ctf-web-privesc`
- 已有完整 Linux shell/SSH/低权限用户，题目需要 sudo、SUID、capabilities、cron、凭据复用、配置错误 -> `ctf-linux-privesc`
- Pwn/Reverse/Kernel/Sandbox/SUID 程序漏洞/二进制输入漏洞/内核环境 -> `ctf-binary-privesc`

## 禁止混用

- Web 题中的 `/readflag` 默认是读 flag 工具，不是默认逆向目标。
- 只有明确二进制漏洞证据时，才从 Web 路线转到 `ctf-binary-privesc`。
- 容器逃逸、内网横向、云环境和域渗透不属于普通 CTF 提权默认路线；除非题面明确要求，不要加载 `infra-exploit`。

## 输出

只输出应加载的专项 skill、理由和 1-3 个最短动作。
