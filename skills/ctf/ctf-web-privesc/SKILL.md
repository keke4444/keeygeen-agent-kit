---
name: ctf-web-privesc
description: CTF Web 题专用的读 flag/提权 skill。用于 Web 题已经拿到 eval、RCE、Web shell、PHP 后门、disable_functions 绕过、open_basedir 绕过、LD_PRELOAD、Imagick、/readflag、/getflag、本地 flag 权限不足等线索时，沿 Web 利用链把 flag 读出来；不要用于普通 Linux 后渗透、容器逃逸、内核提权或二进制漏洞分析。
---

# CTF Web Privilege Path

目标只有一个：沿当前 Web 利用链尽快读到 flag。这里的“提权”通常不是完整渗透里的提权，而是让 Web 题提供的执行链、helper 或环境绕过能读到 root-only flag。

## 硬边界

- 默认保持当前主类为 Web，不要因为 `/readflag`、`/getflag` 是 ELF 就切到 reverse/pwn。
- `/readflag`、`/getflag`、自定义 helper 优先视为“读 flag 工具”，不是默认逆向对象。
- 允许最小诊断：`id`、`whoami`、`pwd`、`ls -l /readflag /getflag /flag*`、`file /readflag`、`mount`、`cat /proc/self/status`、一次 `strings /readflag`。
- 不要默认做容器逃逸、内网横向、内核漏洞、完整后渗透清单。
- 只有题面、附件或运行结果明确指向 helper 有参数校验、输入漏洞、崩溃、算法逻辑时，才转 `ctf-binary-privesc`。

## 权限不足优先规则

当当前链路已经能定位到 flag 或执行到 `/readflag`/`/getflag`，但返回 `Permission denied`、`open_basedir restriction`、`Operation not permitted`、`not authorized`、`uid/euid` 不够等权限错误时，优先把它当作“需要 CTF 提权或换执行上下文”的信号。

- 先尝试题目预期的提权/读 flag 路线：正确调用 helper、清理环境变量、换触发父进程、让 payload 在更高权限/更少限制的上下文执行。
- 不要回到宽泛枚举；不要因为一个权限错误就横向扩展到无关攻击面。
- 同一种触发方式连续 2 次确认只能得到权限错误时，必须立刻停止当前方法，记录为 `method_only` blocked/dead_end，并改换另一条 Web 读 flag/提权路线；不能再做第 3 次同类权限环境诊断。
- 已经确认 `NoNewPrivs`、`nosuid`、sendmail 不存在、父进程限制、容器策略等任一原因能解释当前方法失败时，只能把它作为失败原因记录，下一步必须换路线或请求顾问 pivot，不能继续研究这个限制本身。
- 只有出现明确证据表明整类路线不可行，才记录 `direction_wide`；不要把一次 helper 失败直接判成整个题目方向失败。
- 不要在 `NoNewPrivs`、`nosuid`、sendmail、容器安全策略上无限深挖；这些只用于解释当前方法为什么失败，不能替代拿 flag 路线。

## 常见入口

- PHP `eval($_POST[...])`、Web shell、命令执行、上传落地执行
- `disable_functions`、`open_basedir`、`LD_PRELOAD`、`putenv`、`mail/error_log`、Imagick
- 页面提示执行 `/readflag`、`/getflag`
- `/flag` 存在但当前用户无权限

## 优先顺序

1. 确认当前实例信息：目标 URL、临时目录、后门参数、可写目录、flag/helper 路径。
2. 验证最短执行链：能否直接执行 `/readflag` 或 `/getflag`，输出是否可回读。
3. 若 PHP 函数被禁用，优先沿题面暗示的 Web 绕过链：`LD_PRELOAD`、Imagick delegate/MSL、可触发外部进程的函数、上传/配置文件绕过。
4. 若 helper 执行失败，先修触发上下文：环境变量、父进程、工作目录、stdout/stderr 重定向、当前实例临时目录。
5. 只有当前 Web 链被当前实例证据明确证伪，才考虑切到 `ctf-linux-privesc` 或 `ctf-binary-privesc`。

## `/readflag` 处理规则

遇到 `/readflag` 或 `/getflag`：

```bash
id
ls -l /readflag /getflag /flag* 2>/dev/null
file /readflag /getflag 2>/dev/null
/readflag 2>&1
/getflag 2>&1
```

- 如果直接输出 flag，立即记录并提交。
- 如果 `Permission denied`，优先检查调用方式和执行上下文，而不是研究二进制逻辑。
- 如果用了 `LD_PRELOAD`，注意 SUID 程序在危险环境变量下可能不会提权；尝试干净环境 `execve`、外部进程触发、清理环境变量。
- 如果同一条 `LD_PRELOAD`/Imagick/`error_log`/外部进程触发链已经两次执行 `/readflag` 或 `/getflag` 都是权限不足，当前链立即退出；不得继续做 `id`、`/proc/self/status`、`mount`、`strings` 之外的新一轮环境解释。
- 如果需要确认 helper 是否只是普通读 flag 程序，最多做一次 `strings`；不要把 `setuid`、`seteuid` 字符串直接解释成降权或漏洞。

## Imagick / disable_functions

当题面提示 Imagick、`disable_functions` 或 PHP 后门：

- 先确认 `phpinfo`/`ini_get`/页面提示中的 `disable_functions` 与 `open_basedir`。
- 优先复用当前实例可写目录，不复用旧实例上传物。
- 触发外部进程时，把输出写到当前实例可读文件，再用 Web 后门读取。
- 每次换靶机 URL 或实例，都重新上传 payload、重新确认临时目录和环境，不把旧实例状态当作仍然存在。

### 外部进程触发收敛规则

如果当前路线需要“让 Imagick、`error_log`、sendmail 或其他 PHP/扩展行为启动外部进程”来加载 payload 或执行 `/readflag`：

- 只有已经看到 payload 输出、目标文件生成、`/readflag` 输出或明确的外部程序错误时，才能说“触发成功”或“关键突破”。
- 未生成输出文件、`file_exists=false`、没有 payload 标记、没有 `/readflag` 输出时，只能记为“猜想未验证”，不能当作突破继续扩写。
- 同一类外部进程触发思路最多做 2 次最小验证。连续 2 次没有证明外部进程被触发，必须记录 `method_only` blocked/dead_end，并让顾问重新给 1-3 个动作。
- 不要继续枚举 ImageMagick 格式、`delegates.xml`、`policy.xml`、`MAGICK_CONFIGURE_PATH`、历史 CVE、sendmail 路径或 PHP 包装函数；这些只允许作为一次最小验证的输入，不允许变成新一轮发散清单。
- 如果需要继续 Imagick 方向，下一步必须是可执行的具体 payload 变体，并写明“成功证据是什么、失败后换哪条路线”；不能只做资料型探查。

## 退出条件

- 已拿到 flag。
- 当前 Web 链已用当前实例证据证明不可行，并记录失败点。
- 出现明确二进制/内核/沙箱题证据，转 `ctf-binary-privesc`。
- 已拿到完整 Linux shell 且题目变成普通本地提权，转 `ctf-linux-privesc`。
