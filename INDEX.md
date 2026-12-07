# purge-core2 索引

> 包内地图。命令速查：`node cli/purge.mjs help`
>
> **本版无计分体系**：没有得分点、分值、封顶、去重、加分。

## 顶层结构

| 路径 | 作用 | 量级 |
|---|---|---|
| `cli/purge.mjs` | 零依赖 CLI，全部命令入口 | ~22 KB |
| `mcp/server.mjs` | MCP server（手写 JSON-RPC 2.0） | ~7 KB |
| `rules/` | 6 套规则文本（3 基础 + 2 叠加） | 31 KB |
| `adapters/hosts.mjs` | 13 个宿主适配器注册表 | 6 KB |
| `adapters/inject.mjs` | 规则注入引擎（幂等/可逆/备份） | 7 KB |
| `adapters/mcp-config.mjs` | 7 个 agent 的 MCP 配置生成 | 7 KB |
| `data/tools.mjs` | **60 个工具定义**（CLI+MCP 共用） | 28 KB |
| `data/runner.mjs` | 工具执行器 + 技能自检 + 角色稿 | 8 KB |
| `data/facts.mjs` | 事实库（资产/漏洞/战果/证据/攻击链） | 30 KB |
| `data/knowledge.mjs` | 知识库（POC/EXP 沉淀与复用） | 8 KB |
| `data/evidence.mjs` | 证据账本（claimed→observed 核实链） | 8 KB |
| `skills/roles/` | 6 个角色稿（含公共纪律段） | 75 KB |
| `skills/redteam/` | 28 个渗透实战技能 | 150 KB |
| `skills/hack-skills/` | 103 个攻击 playbook | 1.7 MB |
| `skills/yak-skills/` | 12 个 Yaklang 技能 | 260 KB |
| `test/selftest.mjs` | 37 项自检 | 11 KB |

> 注：`data/score.mjs` 在本版**已删除**。

## 三个核心设计

### 1. 规则文本与宿主解耦

`rules/*.md` 是纯 markdown，不含任何宿主标记。注入时包上标记块：

```
<!-- purge-core:begin -->
（规则正文）
<!-- purge-core:end -->
```

**加新 agent** = 在 `adapters/hosts.mjs` 的 `ADAPTERS` 加一条。

### 2. 一份工具定义，两个入口

`data/tools.mjs` 是唯一真相。CLI 的 `tool <name>` 和 MCP 的 `tools/call` 都走 `data/runner.mjs`：

```
CLI  ─┐
      ├─→ runner.call(name, args) → tools.mjs 的 run(ctx)
MCP  ─┘
```

不会出现「CLI 能用但 MCP 不行」的漂移。

### 3. 数据层不用 SQLite，也不计分

`data/facts.mjs` 用「一个靶标 = 一个 facts.json」，全量读入、原子写回。
知识库与证据账本是独立 JSON（跨靶标共享）。

**记录的是事实，不是分数**：资产有什么端口、漏洞什么状态、拿到哪些入口、每步跑了什么命令。

## 与 purge-core 的差异

删掉了：
- `data/score.mjs`（整个文件）
- 5 个计分工具：`score_list` / `score_hit` / `score_point_save` / `score_board` / `score_report`
- `facts.mjs` 里的 `score_hits` 字段、`addScoreHit` / `scoreBoard` / `listScorePointsFull` / `saveScorePoint`
- `chain_add` 的 `point_code` / `points` / `evidence` 参数（连带计分）
- 报告里的总分、得分明细、未计分条目

保留的：
- 攻击链五阶段（`recon` / `internet` / `boundary` / `internal` / `target`）—— 这是流程划分，不含分值
- `asset_assess` 的 `priority` / `potential` —— 这是"先打谁"的排序，不是分数

## 常改的位置

| 想改什么 | 改哪里 |
|---|---|
| 加 agent | `adapters/hosts.mjs` 的 `ADAPTERS` |
| 改规则文本 | `rules/*.md` |
| 加/改工具 | `data/tools.mjs` 的 `def({...})` |
| 加 CLI 命令 | `cli/purge.mjs` 的 `COMMANDS` 表 |
| 改角色稿 | `skills/roles/role-*.md` |
| 改报告格式 | `data/facts.mjs` 的 `report()` |

## 验证

```bash
node test/selftest.mjs          # 37 项
node mcp/server.mjs --selftest  # 60 个工具 schema
node cli/purge.mjs tool list    # 工具清单
```
