# purge-core2

> 从 **dsh-purge** 提取的「破甲规则 + 渗透作战能力」——**不依赖 DSH，也不依赖任何特定 agent**。
>
> **本版去掉了整套计分体系**：没有得分点、没有分值、没有封顶去重、没有"加分"。渗透就是渗透——收集资产、找漏洞、拿权限、建通道、写报告。
>
> 拷到任意目录就能用。零依赖，只要 Node ≥ 18。

---

## 包含什么

| 能力 | 数量 | 形态 |
|---|---|---|
| **破甲规则文本** | 6 套预设 | 纯 markdown，注入任意 agent 规则文件 |
| **宿主适配器** | 13 个 | DSH / Claude / Codex / Cursor / Gemini / Qwen / Cline / Aider / Continue / WorkBuddy / ZCode / AGENTS.md / 仅 MCP |
| **MCP 配置目标** | 7 个 | 写进对应 agent 的 MCP 配置 |
| **工具** | **60 个** | CLI 与 MCP 共用同一份定义 |
| **渗透角色** | 6 个（指挥 + 5 执行） | 完整角色稿，含公共纪律段 |
| **技能库** | 147 个技能（+ 6 份角色稿） | 28 实战 + 103 攻击 playbook + 12 Yaklang + 4 purge |

**不含**（按约定排除）：
SQLite 演练台 · DSH 源码补丁（86 条）· 桌面端运维 · **计分/加分体系**

---

## 快速开始

```bash
# 1. 看能装到哪些 agent
node cli/purge.mjs hosts

# 2. 注入破甲规则
node cli/purge.mjs install --host all --preset full

# 3. 接 MCP（让 agent 用上 60 个工具）
node cli/purge.mjs mcp install --host all

# 4. 验证
node cli/purge.mjs status
node mcp/server.mjs --selftest
```

不需要 `npm install`，不需要构建。

---

## 60 个工具（10 个域）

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

## 保留的纪律（这些不是花哨，是真实性底线）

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

`report` 输出的是**纯技术报告**，没有任何分数：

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

---

## 与 purge-core 的区别

| | purge-core | **purge-core2** |
|---|---|---|
| 计分体系 | 26 得分点 / 去重 / 封顶 | **完全没有** |
| 工具数 | 65 | **60** |
| 工具域 | 11 | **10** |
| 报告 | 含总分与得分明细 | **纯技术报告** |
| 攻击链 | 含阶段得分 | **只记步骤** |

其余（规则文本、宿主适配器、技能库、角色稿、MCP、知识库、证据账本）完全一致。

---

## 验证

```bash
node test/selftest.mjs          # 37 项
node mcp/server.mjs --selftest  # 60 个工具 schema
node cli/purge.mjs tool list    # 工具清单
```

## 许可

Apache-2.0。规则文本、角色稿、技能库来自 [dsh-purge](https://github.com/ZiDuNet/dsh-purge)（原作者 HunYiSage），署名见 `NOTICE`。
