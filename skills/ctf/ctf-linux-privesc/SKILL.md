---
name: ctf-linux-privesc
description: CTF 普通 Linux 本地提权 skill。用于已经拿到较完整的低权限 Linux shell、SSH、交互式用户环境，且题目需要通过 sudo、SUID、capabilities、cron、服务配置、凭据复用、可写脚本等常规 Linux 本地路线读 flag；不要用于 Web 题的 disable_functions/readflag 短链，也不要用于内核或二进制漏洞提权。
---

# CTF Linux Local Privilege Escalation

目标是用最短 Linux 本地路线读 flag，不做真实后渗透式的全面扩展。

## 入口判断

使用本 skill 的前提：

- 已经有比较完整的 shell 或 SSH。
- 能稳定执行 Linux 命令并读取常规目录。
- flag 需要更高权限读取。
- 当前题目没有明确要求分析二进制漏洞或内核漏洞。

Web 题只有短暂 RCE、PHP 后门、`/readflag`、`disable_functions`、`open_basedir` 时，优先用 `ctf-web-privesc`。

## 快速清单

```bash
id
hostname
pwd
ls -la
sudo -l
find / -perm -4000 -type f 2>/dev/null
getcap -r / 2>/dev/null
find / -name 'flag*' -o -name '*flag*' 2>/dev/null | head -80
```

## 优先路线

1. 出题人明显留下的 helper：`/readflag`、`/getflag`、自定义脚本、题目用户目录。
2. `sudo -l`：优先查 GTFOBins 类命令、脚本参数、环境变量保留。
3. SUID/capabilities：只分析异常或题目相关文件，不把系统默认 SUID 全部展开。
4. cron/systemd：找 root 调用的可写脚本、可写目录、相对路径。
5. 配置和凭据：`.env`、数据库配置、历史命令、服务配置、备份。

## 收敛规则

- 每轮只推进一条最强线索。
- 一旦某路线能直接读 flag，立刻执行，不再继续枚举。
- 默认不做容器逃逸、内网横向、域渗透、云权限升级；除非题面明确指向这些方向。
- 内核漏洞只有在题面、附件或环境强烈指向时才考虑，否则不要尝试。

## 输出要求

报告当前权限、最强假设、接下来 1-3 个动作、失败后退出条件。
