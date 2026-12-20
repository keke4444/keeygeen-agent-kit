# 时间线、内存与流量联合分析

## 统一时间线

1. 先统一时区并保留原始时间字段。
2. 把登录、进程、文件、网络、任务/服务、告警六类事件归一成 `timestamp, host, user, source, action, object, evidence`。
3. 从题面时间、告警、异常账号或 IOC 向前后扩展，不要先导入全部日志造成噪声。
4. 同一事件至少用两个维度关联：时间+进程、时间+用户、进程+连接、路径+哈希。

## 内存

```bash
vol -f MEMORY windows.info
vol -f MEMORY windows.pslist
vol -f MEMORY windows.pstree
vol -f MEMORY windows.cmdline
vol -f MEMORY windows.netscan
vol -f MEMORY windows.malfind
vol -f MEMORY windows.filescan
```

先看异常父子关系、命令行、孤立网络连接和可执行私有内存；再 dump 对应进程或文件。不要仅凭 `malfind` 命中宣布恶意，需结合 VAD 权限、字节特征、线程或连接验证。

Linux 内存按内核配置选择 Volatility 插件或 LiME/AVML 兼容流程；先确认镜像与符号可用性，失败时转向 strings、YARA、ELF 头、进程结构和网络对象的定向搜索。

## 流量

```bash
capinfos TRAFFIC.pcap
tshark -r TRAFFIC.pcap -q -z conv,tcp
tshark -r TRAFFIC.pcap -Y 'dns' -T fields -e frame.time_epoch -e ip.src -e dns.qry.name
tshark -r TRAFFIC.pcap --export-objects http,exported_http
```

先识别会话和协议，再重组对象。重点关联：DNS→IP、HTTP 请求→下载文件、TLS SNI→连接、SMB/RDP/WinRM→横向、周期心跳→C2。自定义协议或加密流量转 `ctf-malware`。

## 收敛

当时间线已解释入口和后续动作时，只补题目所问的缺口。所求是攻击时间、文件名、账号、IP、域名、命令或哈希时，按题目格式组合并验证，不继续做全量 IOC 报告。
