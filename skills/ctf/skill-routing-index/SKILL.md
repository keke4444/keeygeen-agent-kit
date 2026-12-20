---
name: skill-routing-index
description: 给顾问使用的 CTF skill 紧凑索引。它不是解题 skill，而是一份低 token 的路由摘要，帮助顾问在不读取所有深文档的情况下先确定主类、补充 skill 和最短路线。
---

# CTF Skill Routing Index

Use this index for advisor-side routing only. Do not treat it as the exploitation playbook.

## Primary category map

- `ctf-web`: HTTP/HTTPS/API/WebSocket/浏览器应用、SQLi/XSS/SSRF/SSTI/RCE/JWT/IDOR/上传
- `ctf-pwn`: ELF/nc/libc/ROP/heap/format string/seccomp/sandbox
- `ctf-reverse`: APK/WASM/固件/字节码/混淆/自定义 VM/逻辑还原
- `ctf-crypto`: RSA/AES/ECC/PRNG/签名/MAC/LWE/数学构造
- `ctf-forensics`: PCAP/内存/磁盘/日志/图片音频隐写/文件恢复
- `ctf-misc`: 编码/jail/RF/游戏/约束求解/杂项
- `ctf-osint`: 社交媒体/地理定位/公开资料
- `ctf-malware`: 样本/C2/脚本混淆/PE/.NET
- `ctf-ai-ml`: prompt injection/模型攻击/LLM 相关
- `ctf-incident-response`: 主机/安全日志/入侵时间线/WebShell/持久化/横向/威胁狩猎/APT 链
- `ctf-pentest`: 多端口/多主机/API/域/云/Kubernetes/多服务实战链
- `ctf-code-audit`: 多语言源码、依赖和配置的数据流审计
- `ctf-mobile`: Android/iOS/小程序/JNI/Flutter/Unity/移动接口
- `ctf-web3`: Solidity/EVM/智能合约/DeFi/链上取证
- `ctf-web-privesc`: Web RCE/PHP 后门/disable_functions/open_basedir/LD_PRELOAD/Imagick/readflag/getflag/本地 flag 权限不足
- `ctf-linux-privesc`: 已有完整 Linux shell/SSH 后的 sudo/SUID/capabilities/cron/配置泄露/凭据复用
- `ctf-binary-privesc`: Pwn/Reverse/Kernel/Sandbox/SUID 程序漏洞/二进制或内核提权
- `ctf-privesc`: 旧引用兼容壳，新路线尽量不要直接选
- `ctf-tools-skill`: 小脚本、图像/SQL/PHP/编码辅助工具
- `ctf-vision`: 验证码/OCR/图片语义/视频关键帧；本地识别优先，按需调用独立视觉模型
- `ctf-audio`: 音频附件和视频/容器音轨；频谱、波形、声道差分、DTMF/Morse/FSK/SSTV、WAV LSB 与音频隐写
- `stagnation-recovery`: 连续失败、方向老化、强制复盘

## Quick routing cues

- URL + 页面行为 -> `ctf-web`
- nc + ELF/libc -> `ctf-pwn`
- 二进制逻辑分析优先 -> `ctf-reverse`
- 数学和密码结构 -> `ctf-crypto`
- 文件/流量/镜像 -> `ctf-forensics`
- Jail/编码/异构题 -> `ctf-misc`
- 公开资料追踪 -> `ctf-osint`
- 恶意样本 -> `ctf-malware`
- 入侵日志、时间线、持久化、威胁狩猎或 APT 关联 -> `ctf-incident-response`
- 多服务、内网、域、云或 Kubernetes 攻击链 -> `ctf-pentest`
- 源码到敏感操作的数据流 -> `ctf-code-audit`
- APK/IPA/小程序/JNI/移动客户端 -> `ctf-mobile`
- 合约、交易、DeFi 或链上状态 -> `ctf-web3`
- Web 命令执行 + readflag/getflag/本地 flag 权限不足 -> `ctf-web-privesc`
- 完整 Linux shell/SSH -> `ctf-linux-privesc`
- 二进制/内核/沙箱提权证据 -> `ctf-binary-privesc`
- 验证码、图片、视频或必须理解画面的线索 -> add `ctf-vision`
- WAV/MP3/FLAC/OGG/AAC，或 MP4/MKV/AVI/WebM 中存在音轨 -> add `ctf-audio`

## Supplement triggers

- Web RCE、PHP 后门、`/readflag`、`/getflag`、`disable_functions`、`open_basedir` -> add `ctf-web-privesc`
- 完整 Linux shell、`sudo -l`、SUID、capabilities、cron -> add `ctf-linux-privesc`
- Pwn/Reverse/Kernel/Sandbox、helper 崩溃或二进制漏洞 -> add `ctf-binary-privesc`
- 需要脚本模板或小工具 -> add `ctf-tools-skill`
- 本地 OCR/抽帧结果不足或互相矛盾 -> add `ctf-vision` 并按需委派 `vision`
- 音频或视频附件先用 `ffprobe` 枚举所有流；有音轨时 add `ctf-audio`，先跑本地提取、频谱和信号解码，再决定是否委派视觉模型读取生成图
- 三次无新发现或需换脑子 -> add `stagnation-recovery`

## Advisor output contract

Advisor should produce:

1. main skill
2. optional support skill
3. one-sentence strategy
4. `LEAD_STATE`: `hypothesis`, `supported`, `key_lead`, or `dead_end`
5. before `key_lead`, up to 2-3 evidence-backed candidate routes and their cheapest distinguishing tests
6. `LOCKED_PLAN` with 1-3 actions for the current round; the main agent must execute the latest advisor plan, and contrary evidence must be returned to the advisor for a replacement plan rather than used for an autonomous deviation
