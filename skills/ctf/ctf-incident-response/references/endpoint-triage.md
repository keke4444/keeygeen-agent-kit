# 主机应急分流

## Linux

先围绕时间范围收集，不要无边界全盘扫描：

```bash
date -Is; timedatectl 2>/dev/null; hostname; uname -a
last -Faiwx | head -100
journalctl --since 'TIME_START' --until 'TIME_END' --no-pager
find /etc/systemd /etc/cron* /var/spool/cron /tmp /var/tmp /dev/shm -xdev -type f -newermt 'TIME_START' ! -newermt 'TIME_END' -ls 2>/dev/null
ps auxfww; ss -lntup; lsof -nP -i 2>/dev/null
getcap -r / 2>/dev/null; find / -xdev -perm -4000 -type f -ls 2>/dev/null
```

网站目录优先比较修改时间、属主、扩展名和正常基线，再对候选做内容搜索：

```bash
find WEB_ROOT -type f -printf '%TY-%Tm-%Td %TH:%TM:%TS %u %m %p\n' | sort
grep -RInE 'eval\(|assert\(|base64_decode|gzinflate|shell_exec|Runtime\.getRuntime|ProcessBuilder' WEB_ROOT 2>/dev/null
```

同时检查 `authorized_keys`、`sudoers`、Shell 启动文件、systemd unit/timer、cron、`ld.so.preload`、容器挂载和 Kubernetes 服务账号。容器证据只说明题目环境边界，不代表解题容器已经逃逸。

## Windows 离线材料

在 Kali 中优先解析证据文件，不假设可直接执行 Windows 命令：

- EVTX：登录 4624/4625、特权 4672、进程 4688、服务 7045、计划任务 4698、日志清除 1102。
- 注册表：SAM/SYSTEM/SECURITY/SOFTWARE、用户 NTUSER.DAT，重点看 Run/RunOnce、服务、网络配置和 USB 痕迹。
- Prefetch、Amcache、Shimcache、SRUM、LNK/Jump List、PowerShell Operational 和 Defender 日志用于补执行时间线。
- MFT、USN Journal 与事件日志交叉确认文件创建、改名、删除和时间戳伪造。

常用 Kali 工具：`python-evtx`、`regipy`、`yarp`、`sleuthkit`、`plaso/log2timeline`、`chainsaw`、`hayabusa`。工具不存在时先用 Python 库或现有解析器完成最小提取。

## 结论格式

每条发现记录：时间、主机/用户、对象、动作、原始证据文件与行号/记录号、可信度、下一跳。不要只写“疑似木马”而没有路径、哈希、进程或网络证据。
