---
name: ctf-main
description: CTF 总路由 skill。供顾问和主攻手在题目开始、停滞复盘、跨类 pivot 时使用。负责根据题目元数据、附件、已确认发现与当前卡点，选择下一步应该加载的专项 skill，并把每轮路线压缩成 1-3 个最短动作。它不负责代替专项 skill 完整解题。
---

# CTF 总路由

这是整个 CTF skill 体系的唯一主入口。未确认关键线索时，保留 2-3 条有证据依据的候选路线并优先验证价值最高的一条；互不依赖且成本低的验证可以并行。不要无证据加载全部同类 skill。

## Flag First

CTF 的目标是尽快拿到 flag，不是完整研究攻击面，也不是做无关的大范围安全测试。

- 路线证据分为四种状态：`hypothesis`（待验证猜想）、`supported`（已有部分当前实例证据）、`key_lead`（已验证且能直接推进 flag 链）、`dead_end`（当前实例证据已明确证伪）。
- 没有 `key_lead` 时，可以做聚焦侦察、枚举和必要深挖；保留 2-3 条候选路线，优先验证 `supported`，不要把题名、版本号、工具提示或一次模糊输出直接升级为关键线索。
- 只有达到 `key_lead`，例如可复现的可控入口、已确认漏洞、稳定可读明文、源码关键函数、shell/RCE、明确权限边界，才切到沿该线索追 flag。
- 已经接近 flag 但遇到权限不足时，优先考虑 CTF 提权或换执行上下文来读 flag，不要退回宽泛侦察。
- 每轮追 flag 优先安排 1-3 个最短动作：构造 payload、打当前实例、读取输出、提取 flag、提交 flag；如果动作产生新证据或同一链仍缺必要环节，下一轮可以继续追加实验。
- `key_lead` 被验证到 flag 或明确证伪前，默认不扩展无关攻击面；允许验证同一链所需的相邻条件，也允许顾问根据新证据更新路线。
- 工具缺失、API/网络超时、权限审批、容器资源、命令语法和环境差异属于执行故障，不计为路线失败。重复同一有效实验且没有新信息才计一次失败；每次产生新证据时继续推进并重置重复失败计数。
- 只有当前 `key_lead` 已被当前实例证据证明不能通向 flag，才记录 `dead_end`。出现相反证据或路线状态变化时重新调用顾问，由顾问更新路线；主攻手仍必须执行最新顾问路线。
- “关键突破”必须有当前实例证据，例如 flag 输出、目标文件生成、payload 标记、权限变化或明确错误回显；只有推测、配置名、版本号、历史漏洞名时标为 `hypothesis`，不能锁定为 `key_lead`。

## 角色分工

- 顾问优先读取本 skill 和 `skill-routing-index`，负责分类、纠偏、给出建议路线。
- 主攻手根据顾问给出的路线加载对应深度 skill 执行。
- 如果题型已经非常明确，主攻手可以直接进入专项 skill，但仍要遵守本 skill 的 pivot 规则。

## 输入优先级

下面是默认检查清单，可按当前材料价值调整顺序：

1. 题目元数据：题目名称、分类、分值、题面、是否多 flag
2. 附件与源码：压缩包、二进制、镜像、脚本、前端资源、说明文件
3. 目标服务：URL、IP:PORT、协议、登录信息、下载链接
4. 已确认发现：VERIFIED/confirmed/exploited、credentials、token、cookie、shell、WSS 参数
5. 当前阻塞点：哪一步失败、已经证伪了什么、还缺哪条证据

## 路由总原则

- 先判断最可能的主类别，再决定是否加载补充 skill；证据跨类时允许保留候选类别。
- 每轮给主攻手 1-3 个最短动作；没有 `key_lead` 时可覆盖 2-3 条候选路线中的低成本区分实验，有 `key_lead` 后聚焦同一条 flag 链。
- 信息不足时先做低成本澄清，不展开无依据的大规模尝试。
- 题型不明时默认只加载最可能的主类；两个类别都有当前证据时可以同时加载，避免只凭扩展名过早锁类。
- 拿到命令执行或低权限环境后，先按题型选择提权专项：Web 读 flag 用 `ctf-web-privesc`，普通 Linux shell 用 `ctf-linux-privesc`，二进制/内核/沙箱提权用 `ctf-binary-privesc`。
- 需要脚本模板或小工具时再加载 `ctf-tools-skill`。
- 题目出现验证码、图片、视频或必须理解画面的线索时加载 `ctf-vision`；先本地 OCR/抽帧，只有语义识图或结果矛盾时再委派 `vision` 子代理。
- 题目出现音频附件，或视频/媒体容器中存在音轨时加载 `ctf-audio`；先用 `ffprobe` 枚举全部流，再做音轨提取、频谱、波形、声道差分和信号解码，生成图需要语义识别时才补 `ctf-vision`。
- 连续停滞、方向老化或多次失败时再加载 `stagnation-recovery`。
- 已达到 `key_lead` 时，顾问把每轮路线压缩成沿该线索拿 flag 的动作；`hypothesis` 或 `supported` 阶段仍可保留 2-3 条候选路线。
- 专项路线重复验证无新信息时，顾问根据有效失败次数和已有证据决定继续、补实验或记录 `dead_end`；工具/API/网络/权限审批/资源错误不作为路线证伪，产生新证据的失败也不强制切线。
- 不要在开局仅凭题名/分类泛搜知识卡片；先从当前题题面、附件、服务响应里找到突破口。
- 当前题达到 `key_lead` 后，如果线索含具体技术名、漏洞链、函数名、协议名、文件格式、接口路径、错误信息，或 2 个以上组合特征，先用这些线索检索历史知识卡片。
- 知识卡片只作路线参考，不能当作当前题事实；高度匹配时，由顾问把卡片主线编入下一轮 1-3 个当前实例验证动作，主攻手按最新顾问路线执行。

## 最小化澄清模板

当题目描述模糊、材料不足或当前方向不清晰时，顾问先产出这 5 个要点，再选 skill：

1. 当前最像哪一类题
2. 现有材料里最值钱的证据是什么
3. 还缺的关键证据是什么
4. 下一步最短验证动作是什么
5. 如果验证失败，下一跳去哪个 skill

## 主类别路由

### Web

加载 `ctf-web` 的信号：

- 目标是 HTTP/HTTPS、WebSocket、GraphQL、REST API、登录页面、前后端应用
- 题面、源码或行为指向 SQLi、XSS、SSRF、SSTI、RCE、JWT、上传、授权绕过、原型污染

### Pwn

加载 `ctf-pwn` 的信号：

- 给了 ELF/so/libc、远程 nc 服务、崩溃点、栈堆利用、ROP、沙箱、格式化字符串

### Reverse

加载 `ctf-reverse` 的信号：

- 给了二进制、APK、WASM、固件、自定义 VM、字节码、混淆脚本，重点是理解逻辑

### Crypto

加载 `ctf-crypto` 的信号：

- RSA、AES、ECC、LWE、PRNG、签名、MAC、数学构造、编码背后本质是密码学

### Forensics

加载 `ctf-forensics` 的信号：

- PCAP、磁盘镜像、内存、日志、图片/音频隐写、文件恢复、侧信道痕迹

### Vision

加载 `ctf-vision` 的信号：

- Web 验证码、图片附件、截图、二维码、动态图、视频或逐帧线索
- 已完成本地 OCR/抽帧，但文字候选冲突、画面语义不清或需要定位视觉区域
- 不要因为附件扩展名是图片就跳过文件结构、元数据和隐写检查；视觉模型只负责理解可见画面

### Audio

加载 `ctf-audio` 的信号：

- WAV、MP3、FLAC、OGG、AAC 等音频附件，或题面提示声音、频谱、波形、电话音、无线电、SSTV、Morse、DTMF、FSK
- MP4、MKV、AVI、WebM 等视频或媒体容器存在音轨、多音轨、异常声道或需要比较音频差分
- 视频附件必须先用 `ffprobe` 枚举全部流；不能只凭“视频”扩展名直接把全部精力放到逐帧图像
- 频谱或波形图生成后，确定性 OCR/二维码失败且必须理解可见内容时，再补 `ctf-vision`

### Misc

加载 `ctf-misc` 的信号：

- 编码、pyjail、bashjail、DNS、RF/SDR、游戏、约束求解、异构杂项

### OSINT

加载 `ctf-osint` 的信号：

- 社交媒体、地理定位、公开记录、域名和公开基础设施情报

### Malware

加载 `ctf-malware` 的信号：

- 恶意样本、C2、脚本混淆、PE/.NET、流量中的木马行为

### AI/ML

加载 `ctf-ai-ml` 的信号：

- 模型文件、对抗样本、投毒/后门、模型提取与隐私、提示注入、RAG、智能体或 MCP 工具链

### 应急响应与 APT

加载 `ctf-incident-response` 的信号：

- 主机/安全设备日志、网站目录、磁盘或内存、入侵时间线、WebShell、持久化、隧道、横向移动、威胁狩猎
- APT 题先由它串联时间线和攻击阶段；提取出样本、C2 配置或加密协议后补 `ctf-malware`

### 实战渗透

加载 `ctf-pentest` 的信号：

- 多端口、多主机、VPN/内网、API 攻击链、Active Directory、云、Kubernetes 或多服务信任关系
- 单一网站漏洞仍使用 `ctf-web`，不要因为题面写“渗透”就做无边界扫描

### 源码审计

加载 `ctf-code-audit` 的信号：

- 给出完整或部分源码、依赖和配置，核心任务是从入口追到敏感操作并构造利用链
- 支持 Java、PHP、Python、Go、JavaScript/TypeScript、.NET、C/C++、Rust、Ruby

### 移动端

加载 `ctf-mobile` 的信号：

- Android、iOS、微信小程序、Flutter/Unity、JNI/so、移动接口、证书锁定或客户端签名
- 原生算法、壳和虚拟机成为核心阻塞时补 `ctf-reverse`

### 区块链

加载 `ctf-web3` 的信号：

- Solidity/EVM、智能合约、DeFi、交易回放、链上状态、预言机、价格或会计漏洞

## 补充 skill 触发条件

### 提权专项

不要把所有“提权”混成一条路线。按下面规则直接加载对应 skill：

- `ctf-web-privesc`：Web 题已经拿到 eval/RCE/Web shell/PHP 后门，或出现 `disable_functions`、`open_basedir`、`LD_PRELOAD`、Imagick、`/readflag`、`/getflag`、本地 flag 权限不足。
- `ctf-linux-privesc`：已经拿到完整 Linux shell/SSH/低权限用户，题目需要 sudo、SUID、capabilities、cron、配置泄露、凭据复用等普通 Linux 本地提权。
- `ctf-binary-privesc`：题目明确是 Pwn/Reverse/Kernel/Sandbox，或 helper 本身出现输入漏洞、崩溃、内核/沙箱环境，需要反汇编/调试才能读 flag。
- `ctf-privesc`：仅作为旧引用兼容壳。新路线不要主动选择它。

### `ctf-tools-skill`

仅在需要脚本模板、图像/编码/SQL/PHP 小工具、批量解码或复现 exploit 辅助脚本时加载。

### `stagnation-recovery`

只在以下情况触发：

- 同一主线 3 次无新发现
- 已确认方向不再增益
- 顾问要求强制复盘

## Web 内部分层

对于 Web 题，不再引入第二套顶层 Web skill。统一由 `ctf-web` 负责，并在其内部按以下顺序推进：

1. 快速侦察：状态码、标题、技术栈、路由、JS、隐藏端点
2. 高价值快测：认证、授权、注入、文件功能、内部调用
3. 专项深挖：SQLi、XSS、SSRF、RCE、JWT、IDOR、上传、业务逻辑
4. 拿到 RCE 或 shell 后，按上下文转 `ctf-web-privesc` 或 `ctf-linux-privesc`

## 顾问输出格式

顾问给主攻手的路由建议应压缩成：

- 当前主类：<ctf-web / ctf-pwn / ...>
- 补充 skill：<无 / ctf-web-privesc / ctf-linux-privesc / ctf-binary-privesc / ctf-tools-skill>
- 策略结论：<一句话；如果已有关键线索，必须说明如何沿线索拿 flag>
- 建议路线:
1. <沿当前关键线索读/提取/提交 flag 的动作 + 预期证据>
2. <同一线索的最小调整 + 预期证据>
3. <可选动作 + 退出条件>

## 常见 pivot 规则

- Web 题拿到命令执行、`/readflag`、`/getflag`、PHP 后门、`disable_functions` 或本地 flag 权限不足后，转 `ctf-web-privesc`，不要误切 reverse/pwn。
- 已有完整 Linux shell 且不是 Web 短链时，转 `ctf-linux-privesc`。
- 只有 Pwn/Reverse/Kernel/Sandbox 或 helper 明确有二进制漏洞证据时，转 `ctf-binary-privesc`。
- Forensics 里提取出恶意样本后，可以转 `ctf-malware`
- Forensics 出现真实入侵时间线、账号/进程/持久化和多日志关联后，转 `ctf-incident-response`
- 应急/APT 提取出样本配置、C2 或反分析逻辑后，转 `ctf-malware`
- 移动端难点变成原生算法、壳、VM 或反调试后，转 `ctf-reverse`
- 源码审计确认具体 Web 漏洞后，转 `ctf-web` 做最短验证
- Reverse 出算法后，若核心是密码学，转 `ctf-crypto`
- Web 题如果真实难点变成浏览器终端 / WSS 参数提取，可保留在 `ctf-web`，不要误切到 `ctf-misc`

## 结束条件

满足以下任一条件即可结束本 skill 当前回合：

- 主 skill 已确定，主攻手拥有 1-3 个可执行动作
- 已明确需要某个提权专项 skill 作为补充 skill
- 当前路线被证伪，需要顾问重新建议主线


## Key Lead Knowledge Card Search

- KEY_LEAD_KB_SEARCH: Do not search historical knowledge cards at the opening only from title/category; first find a current-challenge lead from the statement, attachments, or service response.
- KEY_LEAD_KB_SEARCH: After verified key leads appear, search cards with concrete traits: technology names, exploit-chain terms, function names, protocol names, file formats, endpoint paths, error messages, or 2+ combined traits.
- KEY_LEAD_KB_SEARCH: Cards are references, not current facts. For highly matched cards, verify the mainline in 1-3 current-instance actions before adjacent branches with different permission/execution context.
