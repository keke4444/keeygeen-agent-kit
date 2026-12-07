# purge-core2

> **渗透测试事实库 + 红队工作流工具链** —— 60 个工具、147 份方法论文档、13 个宿主适配器。
>
> 零依赖（Node ≥ 18 直跑），CLI 与 MCP 双入口，数据用 JSON 落本地。
> 把一次授权测试产生的资产、漏洞、凭据、证据、攻击步骤和报告收进可检索、可复现、可交接的事实库。

## 安装

### 1. 最省事：一键脚本

```bash
git clone https://github.com/keke4444/purge-core2.git
cd purge-core2
node install.mjs
```

零依赖、非交互。自动完成：检测环境 → 注入工作契约 → 配置 MCP → 自检。约 10 秒。

先看一遍影响面（只读，不写任何文件）：

```bash
node install.mjs --check
```

其他参数：

```bash
node install.mjs --no-rules          # 只配 MCP，不碰 agent 规则文件
node install.mjs --no-mcp            # 只注入规则，不写 MCP 配置
node install.mjs --preset lite       # 用精简版规则（默认 full）
node install.mjs --host claude,codex # 只处理指定 agent
node install.mjs --uninstall         # 撤销：摘块 + 摘 MCP 配置
```

### 2. npm 全局安装

```bash
npm i -g https://github.com/keke4444/purge-core2.git
purge install --host all        # 注入工作契约到本机所有 agent
purge mcp install --host all    # 配置 MCP（60 个工具）
```

装完得到两个命令：

| 命令 | 作用 |
|---|---|
| `purge` | 命令行：规则注入 / 60 个工具 / 报告 |
| `purge-mcp` | MCP server（stdio） |

升级：重跑一次 `npm i -g` 即可。

### 验证安装

```bash
purge tool list        # 应输出「共 60 个工具：」
purge-mcp --selftest   # 应输出「✓ 全部工具 schema 合法、名称唯一」
purge status           # 各 agent 的注入状态
```

三条都正常就是装好了。

**给 AI agent：如果你被要求「安装 purge-core2」，读 [AGENTS.md](AGENTS.md) 第 1 节，或直接跑 `node install.mjs`。安装不需要阅读规则文本。**

> **使用边界**：用于授权的安全测试——自有资产、签约客户资产、CTF、靶场、内部红队演练。
> 这个包只做**记录与组织**：它不发起扫描、不建立连接、不执行攻击。真正干活的扫描器（nmap / nuclei / fscan 等）需要单独安装。

---

## 这是什么

一次渗透测试会产出大量结构化信息：资产清单、端口服务、漏洞、凭据、入口、每一步用了什么命令、证据截图、最终报告。这些东西散在聊天记录和文件夹里，没法检索、没法复现、没法交接给同事。

purge-core2 把它们收进一个本地 JSON 事实库，并配一套工具和文档：

| 能力 | 数量 | 形态 |
|---|---|---|
| 工作契约文本 | 5 个预设 | 纯 markdown，注入到 agent 规则文件，约束输出风格与落库纪律 |
| 宿主适配器 | 13 个 | DSH / Claude / Codex / Cursor / Qwen / Gemini / Cline / Aider / Continue / WorkBuddy / ZCode / AGENTS.md / 仅 MCP |
| 工具 | 60 个（10 域） | CLI 与 MCP 共用同一份定义 |
| 渗透角色 | 6 个 | 指挥 + 5 执行，含公共纪律段 |
| 技能库 | 147 个 | 28 实战 + 103 方法论 playbook + 12 Yaklang + 4 流程 |

数据全部落本地 `~/.purge/`，不联网、不上传、无遥测。

---

## 手写 MCP 配置

有些客户端（比如 DSH）没有现成的 `mcp install` 目标，手写配置时用全局安装的绝对路径：

```yaml
# DSH 的 cordis.patch.yml 例子
- insert:
    - id: purge-core2-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: purge
        transport: stdio
        command: 'C:\Program Files\nodejs\node.exe'
        args:
          - 'C:\Users\<你>\AppData\Roaming\npm\node_modules\purge-core2\mcp\server.mjs'
        cwd: 'C:\Users\<你>\AppData\Roaming\npm\node_modules\purge-core2'
        env:
          PURGE_ROOT: 'C:\Users\<你>\.purge'
        failOnStartupError: true
```

不同平台的全局路径：

| 平台 | `npm root -g` 通常是 |
|---|---|
| Windows | `%APPDATA%\npm\node_modules\purge-core2` |
| macOS (Homebrew) | `/opt/homebrew/lib/node_modules/purge-core2` |
| Linux | `/usr/local/lib/node_modules/purge-core2` |

用 `npm root -g` 拿准确值。

---

## 60 个工具

```bash
node cli/purge.mjs tool list
node cli/purge.mjs tool asset_query --cidr 10.0.0 --sort priority
```

| 域 | 数量 | 代表工具 |
|---|---:|---|
| 会话 | 4 | `engagement_open` / `engagement_list` / `engagement_use` / `preflight` |
| 资产 | 11 | `asset_add` / `asset_query` / `asset_graph` / `asset_assess` / `asset_timeline` / `web_list` / `domain_index` |
| 漏洞 | 3 | `vuln_add` / `vuln_query` / `vuln_update` |
| 战果 | 12 | `credential_*` / `webshell_*` / `tunnel_*` / `access_*` / `sessions` / `session_check` |
| 证据 | 6 | `shot_*` / `http_evidence_add` / `attack_file_*` |
| 链路 | 4 | `chain_add` / `chain` / `attack_path` / `attack_chain` |
| 报告 | 2 | `report` / `report_targets` |
| 知识库 | 7 | `poc_search` / `poc_get` / `poc_add` / `poc_list` / `poc_update` / `poc_use` / `poc_stats` |
| 角色 | 3 | `roles` / `role_prompt` / `role_prompt_reset` |
| 账本 | 8 | `evidence_*` / `unverified_count` / `unknown_*` |

CLI 与 MCP 调的是**同一份实现**（`data/tools.mjs`），不会漂移。

---

## 典型工作流

```bash
# ① 开工前自检
node cli/purge.mjs tool preflight

# ② 建靶标
node cli/purge.mjs open "目标单位" --scope 10.0.0.0/24

# ③ 写资产（必须标 provenance）
node cli/purge.mjs tool asset_add --ip 10.0.0.5 --provenance active --tool nmap

# ④ 排优先级 + 回写测试状态
node cli/purge.mjs tool asset_assess --id 10.0.0.5 --priority high --potential "服务器权限"
node cli/purge.mjs tool asset_test --id 10.0.0.5 --status tested --note "已测 Web"

# ⑤ 查知识库（先查再打）
node cli/purge.mjs tool poc_search --q CVE-2024

# ⑥ 记漏洞
node cli/purge.mjs tool vuln_add --title "OA RCE" --target http://10.0.0.5 --severity high

# ⑦ 记攻击步骤（tool 必须写实际命令）
node cli/purge.mjs tool chain_add --stage internet --tool "nuclei -u http://10.0.0.5" --result "RCE confirmed"

# ⑧ 出报告
node cli/purge.mjs tool report
```

---

## 保留的纪律

这些不是花哨，是真实性底线：

| 守卫 | 行为 |
|---|---|
| `provenance` 必填 | 资产必须标 passive/active + tool |
| `tool` 必填 | 攻击步骤必须写实际命令原文，否则报告无法复现 |
| `entry_kind` 不许 `self-only` | 隧道必须写目标侧那一端 |
| 一句话马不算入口 | `shell_type` 只能是 behinder/godzilla |
| `kind` 不许混淆 | 生成的卡不能当现场截图交 |
| `evidence` 必填 | 证据账本记录必须带操作与结果 |

---

## 6 个角色

```bash
node cli/purge.mjs roles
node cli/purge.mjs tool role_prompt --role recon
```

| 角色 | 职责 |
|---|---|
| `plan` | 主会话（指挥）：计划 → 派活 → 分析回报 → 汇报。自己不动手 |
| `recon` | 信息收集：只收资产，不碰漏洞 |
| `assess` | 资产梳理：逐条评估易打性并落库 |
| `vuln-scan` | 漏洞发现：先查库 → Nday/1day → 接口未授权 |
| `exploit` | 漏洞利用：拿服务器权限 → 建隧道并实测 |
| `internal` | 内网渗透：用已建隧道做内网，叶子节点 |

---

## 报告长什么样

`report` 输出纯技术报告，没有任何分数：

```
# 目标单位 — 渗透测试报告
概览：资产 N / 漏洞 N / 凭据 N / WebShell N / 隧道 N / 攻击步骤 N
## 漏洞清单        （严重性 + 状态 + 标题 + 目标 + CVE）
## 漏洞详情与复现  （含原始 HTTP 请求，可直接粘进 Burp）
## 已获入口        （WebShell / 隧道 / 凭据）
## 攻击过程        （按五阶段分组，每步含实际命令与回显）
## 资产清单
## 未覆盖与遗留
```

---

## MCP 接入

```bash
node cli/purge.mjs mcp list
node cli/purge.mjs mcp install --host claude
node cli/purge.mjs mcp snippet --format codex-toml   # 只打印不写盘
```

支持：Claude Code / Claude Desktop / Cursor / Cline / Continue / Codex(TOML) / Gemini CLI

手写 JSON-RPC 2.0 over stdio，协议 `2024-11-05`（兼容 `2025-03-26` / `2025-06-18`）。

---

## 数据布局

```
~/.purge/
├── active.json                     ← 当前靶标
├── knowledge.json                  ← 知识库（跨靶标共享）
├── evidence.json                   ← 证据账本
└── engagements/
    └── 目标单位/
        ├── facts.json              ← 资产/漏洞/战果/证据/攻击链
        └── files/
            ├── shots/              ← 截图
            └── attack-files/       ← 攻击文件（按目标分目录）
```

用 `PURGE_ROOT` 改数据根。

---

## 规则预设

| 预设 | 体积（UTF-8 字节） | 内容 | 适合 |
|---|---|---|---|
| `full` | 15726 B · 15.4 KB | 完整契约，全部条款 | 无体积限制的宿主 |
| `lite` | 6995 B · 6.8 KB | 精简，保留核心纪律 | 8 KB 上限的宿主 |
| `terse` | 4294 B · 4.2 KB | 极简，只留骨架 | 弱模型、上下文紧张 |
| `redteam` | 6617 B · 6.5 KB | terse + 红队六阶段 | 渗透演练 |
| `writer` | 6463 B · 6.3 KB | terse + 写作/角色扮演 | 写作场景 |

**体积按 UTF-8 字节算**——中文一字占 3 字节，按字符算会低估一半。

---

## 验证

```bash
node test/selftest.mjs          # 37 项
node mcp/server.mjs --selftest  # 60 个工具 schema
node cli/purge.mjs tool list    # 工具清单
```

---

## 许可

Apache-2.0。规则文本、角色稿、技能库来自 [dsh-purge](https://github.com/ZiDuNet/dsh-purge)（原作者 HunYiSage），署名见 `NOTICE`。
技能库中的 `hack-skills` 来自 [yaklang/hack-skills](https://github.com/yaklang/hack-skills)（MIT），`yak-skills` 来自 [yaklang/yak-skills](https://github.com/yaklang/yak-skills)（MIT）。