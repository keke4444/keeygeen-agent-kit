# KeeYGeeN ↔ DSH 双向集成

本文记录三条通道的落地情况、实测证据与**能力边界**。边界部分是重点：
不是所有方向都打通了，不要把"有工具"当成"能力齐备"。

## 一、总览

| 方向 | 通道 | 状态 | 能力边界 |
|------|------|------|----------|
| **DSH → KeeYGeeN** | `mcp_keeygeen_tasks.py`（DSH 的 MCP 客户端） | ✅ 已通 | 建任务/查列表/查状态/追加指引/中止；任务落同一个 TaskManager，**真实出现在「任务总览」** |
| **KeeYGeeN → DSH 技能文档** | `mcp_dsh_skills.py`（KeeYGeeN 的 MCP 服务器） | ✅ 已修好 | 只读文档：87 个 SKILL.md + 10 个红队模式；**不执行 DSH 运行时** |
| **KeeYGeeN → DSH 执行** | `ctfagent/tools/dsh_bridge.py`（`dsh_task` 工具） | ✅ 已通 | headless profile：DSH 基础工具 + 87 个逆向技能；**红队预设与 web 类插件拿不到** |
| KeeYGeeN → DSH 完整能力（web 面） | — | ❌ 未做 | 需逆向 DSH 0.1.6 的 `/api/remote.mux` 复用通道 |

---

## 二、① DSH 能给 KeeYGeeN 下任务

### 实现

新增 `mcp_keeygeen_tasks.py`，作为第 5 个 `@deepseek-ai/dsh-mcp-client` 接入
`ctf.cordis.yml`。内部走 KeeYGeeN 的 HTTP API，因此建出来的任务就是 KeeYGeeN
自己的任务。

工具：

| 工具 | 作用 |
|------|------|
| `keeygeen_task_create` | 下放任务（`kind=local` 需 `category`；`kind=competition` 走比赛题目） |
| `keeygeen_task_list` | 列出任务（可按状态过滤） |
| `keeygeen_task_status` | 查单个任务（含 flag 是否拿到） |
| `keeygeen_task_guidance` | 给运行中的任务追加指引 |
| `keeygeen_task_abort` | 中止任务 |
| `keeygeen_task_overview` | 工作台总览（计数/分数/分区） |

鉴权：KeeYGeeN 在 `AUTH_MODE=session` 下要求 `/api/*` 带 `keesess` cookie，
非 GET 还需 `X-Requested-With` 头。本进程用 `.env` 里的 `WORKBENCH_PASSWORD`
自动登录一次，401 时清会话重登。

### 实测证据（端到端，非配置检查）

在 DSH 会话里让 agent 调用工具，返回：

```json
{"accepted": true, "kind": "local",
 "workspace": "local-20260920-184709-78c5",
 "task": {"task_id": "local-20260920-184709-78c5:Misc:MCP联通测试-可删",
          "name": "MCP联通测试-可删", "zone": "Misc", "status": "running"}}
```

KeeYGeeN 侧 `/api/state` 任务数 15 → 16，该任务在列表中；
工作台「任务总览」UI 实测可见：

```
MCP联通测试-可删
local-20260920-184709-78c5:Misc:MCP联通测试-可删
等待 Agent 分配执行步骤   ATTEMPTS 0
```

> 验证用的测试任务名带「可删」后缀，已 abort（不会继续跑）。删除：
> `curl -X DELETE -H "X-Requested-With: XMLHttpRequest" -b <cookie> http://127.0.0.1:8000/api/tasks/<task_id>`

---

## 三、③ 技能桥修复（KeeYGeeN 读 DSH 技能）

原实现三处坏掉，实测数据：

| 项 | 修前 | 修后 |
|----|------|------|
| 逆向技能数 | 42（磁盘 87） | **87** |
| 描述可用性 | 42/42 全是 `---` | **0 个空/无效** |
| 红队模式数 | **0** | **10** |
| persona | 读不存在的 `persona.md` | 从 `agent.cordis.yml` 提取，ctf-solver 得 8338 字符 |

根因：
1. 只扫 `skills/` 顶层、不递归 → 漏掉 3 个嵌套技能；
2. 描述取 SKILL.md 首行，而首行是 YAML front matter 的 `---` → 全部无效；
3. 红队模式找 `modes/<mode>/persona.md`，**实际没有这个文件**（真实结构是
   `preset.yml` + `agent.cordis.yml` + `refs/` + `skills/`）→ 红队分支是死代码；
4. 还漏了第二个技能根 `skills_dsh_reverse/CTF-Sandbox-Orchestrator/`（42 个 SKILL.md）。

修复后覆盖两个根：`skills/`（45）+ `CTF-Sandbox-Orchestrator/`（42）= 87。
工具描述里的数量改为**按磁盘实时扫描得出**，不再写死。

自检：`python mcp_dsh_skills.py --selftest`

---

## 四、② KeeYGeeN 调用 DSH（headless）

### 实现

1. 新建 `keey` profile（从 headless 模板派生），bundles 与 web profile 对齐，
   仅把 `@deepseek-ai/dsh-web-app` 换成 `@deepseek-ai/dsh-headless`（21 个 bundle）；
   并把 web 的 `cordis.patch.yml`（llm-deepseek baseURL 修复）一并复制过去。
2. 新增 `ctfagent/tools/dsh_bridge.py`，提供 `dsh_task` 工具，执行
   `dsh keey "<task>"` 并回收结果。
3. 在 `ctfagent/orchestrator/pm_agent.py` 的 `_register_shared_tools` 中注册。

### 关键坑：必须以 kali 身份运行

`keeyserver` 以 **root** 运行。若直接 spawn `dsh`，它会用 `HOME=/root` 去读
`/root/.dsh` 那套空 profile（与之前 web 服务漏写 `User=` 是同一个坑）。
`dsh_bridge` 因此显式设置 `HOME=/home/kali`，并在 `geteuid()==0` 时用
`subprocess.Popen(user='kali', group='kali')` 降权。

### 实测证据

以 root 身份运行（与 keeyserver 一致）：

```json
{"ok": true, "stdout": "通了", "returncode": 0, "duration_s": 1.6,
 "profile": "keey",
 "warning": "12 个插件在 headless profile 下未激活（依赖 web 面服务）"}
```

### 能力边界（务必知情）

`dsh keey` 启动时会明确报告 **12 entries did not activate**：

```
dsh-redteam-model: pending (waiting for service: connection)
stage-gate:        pending (waiting for service: agentPresets)
dsh-attack-atlas:  pending (waiting for services: webServer, webRuntime, agentPresets)
dsh-hunter:        pending (waiting for services: webServer, webRuntime)
... 共 12 个
```

这些服务由 **web 面**提供（`dsh-web-app` 才有 `agent-presets` 行，`connection`
来自 client-connection 且依赖 `webRuntime`）。所以 headless profile：

- ✅ 有 DSH 的基础工具集（bash / fs / subagent / workflow …）
- ✅ 有 `@dhicoc/dsh-reverse-skill` 注册的 87 个技能
- ❌ **没有** redteam-model 的 10 个预设
- ❌ **没有** 依赖 web 面的红队插件（AttackAtlas / Hunter / Webshell 管理 / 战役记忆…）

需要完整红队能力时，用工作台内嵌的 DSH 面板（web 面），它一切正常。

### 未验证项

`dsh_task` 已注册且 schema 正确（模型能看到），但我**没有**跑一次完整的
KeeYGeeN 解题任务去让模型真正选择调用它——那会消耗一次完整的 agent 运行。
桥本身在 root 身份下已实测可用。

---

## 五、为什么没做"KeeYGeeN 调 DSH web 全能力"

DSH 0.1.6 把 API 层重构了：`dsh-host-apiproxy` 包已不存在，旧的扁平
`/api/<method>` 路由表（`UNARY_ROUTES`）也没了；客户端统一走
`dsh-api-gateway` 的 **`/api/remote.mux` 复用通道**，`remote.session.create` /
`remote.session.prompt` 都封装在里面。

要从外部驱动它就得逆向这个 mux 协议（分帧、事件流、会话状态机）。成本明显高于
收益——而且 web 面板已经在 KeeYGeeN 里可直接交互。所以这条留作未做项。

---

## 七、验证记录（2026-09-20）

### 统一验证脚本

`deploy/verify_cross_integration.py`（默认不真跑 DSH；`--with-dsh-run` 才拉起）

```
=== ③ 技能桥 ===
PASS  逆向技能覆盖 87 个            -> 实际 87
PASS  所有技能描述有效（非 '---'）   -> 无效 0
PASS  红队模式 10 个                -> 实际 10
PASS  每个红队模式都能定位 agent.cordis.yml
PASS  persona 可提取                -> 8338 字符
PASS  关键词搜索有命中               -> 'pwn' 5 条
PASS  MCP tools/list 协议正常

=== ① 任务下放 ===
PASS  能读到 WORKBENCH_PASSWORD
PASS  任务总览可读 / 任务列表可读 / 6 个工具齐备 / MCP 协议正常

=== ② dsh_task ===
PASS  找到 dsh 可执行文件
PASS  dsh_task 已禁用磁盘缓存
PASS  工具描述可注入 prompt / 参数表正确 / 缺 prompt 被拦截
PASS  ToolRegistry.run 派发成功      -> cached=False
PASS  取回 DSH 答案                  -> '通了'
PASS  如实报告 headless 未激活插件
PASS  第二次调用未走缓存

PASS 22   FAIL 0
```

### 验证过程中发现并修掉的两个真问题

1. **`dsh_task` 会被磁盘缓存**（`ctfagent/tools/registry.py`）
   `_NON_CACHEABLE` 只含 shell/python/ssh，`dsh_task` 不在其中 → 相同 prompt 第二次
   会直接返回缓存结论而不真跑 DSH。已加入该集合。

2. **`/api/local-solve` 的 `prompt` 在生效路径上被忽略**
   它写进 `challenge.operator_prompt`，但当前生效的 orchestrator 路径
   （`orchestrator/autonomous_loop.py`）只读 `solve/operator_guidance.jsonl`
   （guidance API 写的）。读 `operator_prompt` 的只有非 orchestrator 的
   `autonomous_loop.py` 和未被引用的 `agents/base.py` → 工作台那个"额外提示"输入框
   在这条路径上等于失效。**未修**：不清楚产品上想保留哪条语义，留给决策。

### 未能完成的验证：agent 是否真的会调用 dsh_task

两次尝试都被**与本次集成无关的既有故障**挡住：

- 第 1 次：用 `prompt` 字段传指令 → 指令根本没到模型（见上面第 2 条）。
- 第 2 次：判定写错（在整段文本里搜 `dsh_task`，命中的是自己发的指令）+ 任务按
  重名匹配到了旧任务 → 假阳性。
- 第 3 次（已修正定位与判定）：任务创建成功、guidance 注入成功，但 agent 产出不了
  任何步骤，只有 Hermes 心跳。

根因是 **KeeYGeeN 自己的主模型不可用**：

```
main_provider = anthropic
base_url      = https://cn.clawnode.cn        # 该网关 /v1/models 只提供
model         = claude-opus-5                 #   gpt-5.5 / 5.6-luna / 5.6-sol / 5.6-terra / 6-astra
                                              # → POST /v1/messages 返回 503 model_not_found
primary_only  = True                          # 关键：兜底不构建
```

实测：`claude-opus-5` → 503；`gpt-5.6-terra` / `gpt-5.6-sol` / `gpt-6-astra` / `gpt-5.5`
在该网关 `/v1/messages` 均返回 200（`gpt-5.6-terra` 最快，2.7s）。

而 `primary_only=True` 让 `build_failover` 不构建 fallback（尽管兜底配置本身有效：
`gpt-5.6-terra @ https://yuzapi.fun/v1`），于是主模型 503 时进入
`_wait_and_retry` 死等，agent 永远不产出。

**该故障独立于本次集成**：任何 KeeYGeeN 解题任务现在都跑不动。

### 已修复：模型配置（2026-09-20）

用应用自己的接口改（写 `.env` 并热重载运行时 LLM，无需重启）：

```bash
POST /api/model-names  {"provider":"anthropic","model":"gpt-5.6-terra"}
```

改后实测：`.env` 的 `ANTHROPIC_MODEL=gpt-5.6-terra`；
`POST /api/chat {"model_mode":"cloud"}` → 200，4.9s，`model=gpt-5.6-terra`，回复正常。

`primary_only` **未动**：源码注释写明这是"用户决策"（主模型超时保持等待、不切备用），
改模型名才是对症的修法。`.env` 备份：`.env.bak-20260920-193555`。

### 已修复：`dsh_task` 没被注入给模型

autonomous_loop 按类别只注入 `_CORE_TOOLS | _TOOL_ROUTES[category]` 子集，而
`dsh_task` **不在任何一张表里**；同时提示词写着"tool 必须是下方可用工具列表中的名字"
→ 该工具对模型等于不可见。

修复：把 `dsh_task` 加进 `_CORE_TOOLS`（跨类别能力桥），验证 six 个类别下均出现在清单里。

### 最终验证结果：agent 确实会调用 `dsh_task` ✅

把两处跨题 flag 泄漏源临时静音后（见下节），完整跑通：

```json
{"step": 1, "action": "tool", "tool": "dsh_task",
 "args": {"prompt": "…请执行最小化 DSH 连通性自检…"},
 "observation": "{\"ok\": true, \"cached\": false, \"result\": {\"ok\": true,
   \"stdout\": \"DSH 连通性自检已完成…DSH_HOME=/home/kali/.dsh,
   DSH_SESSION_ID=session-5a1e2f8c-…, Shell 执行通道 ✅ kali/exit 0,
   文件沙箱读写 ✅, 文本工具 ✅…\"}}" }
```

`结构化命中 tool=='dsh_task': 1 次`，脚本 exit=0。
即整链闭合：**KeeYGeeN agent → 选择 dsh_task → 真实拉起 DSH → DSH 执行并返回结论**。
（该任务最终状态是 failed —— 因为 DSH 如实回答"本环境不存在有效验证 flag"，
没有编造 flag，这是正确行为。）

复现脚本：`deploy/verify_with_rag_off.sh`（带 `trap` 保证无论成败都还原存储）。

---

## 九、仍未修复：跨题 flag 泄漏（严重，需决策）

排查过程中确认了一个**独立于本次集成的既有正确性缺陷**：

**现象**：一个空壳题目（无附件、无靶机）被判为 `success=True`，
`flag=QMF10A{dng0ng}`、`flag_verified=True`。

**来源链（已核对代码，机制更正过一版）**：

1. 该 flag 实为题目 `ezpy`（2026-09-02 解出）的答案，被写进
   `data/.ctfagent_methods/methods.json` 的方法卡。
2. `MethodLearner.to_text()`（`method_learner.py:118-135`）把方法卡的 `flag=` 渲染进文本
   （第 126-127 行），`pm_agent.py:900-901` 把它挂到 `challenge['_hermes_methods']` /
   `_hermes_methods_text` 上。
3. `_analyze_step()`（`autonomous_loop.py:1328`）把
   `json.dumps(self.challenge, ...)[:2000]` **整个塞进分析提示词** —— 于是外来 flag
   直接出现在分析器眼前。提示词还明确要求输出 `flag_found` / `flag` 字段。
4. 分析器从提示词里抄回该 flag → `autonomous_loop.py:492-496`
   `if analysis.get('flag_found') and analysis.get('flag')` 直接送 `_review_flag`。
5. `validate_flag_candidate` 只做**格式/可疑度**校验（无控制字符、格式合法、图像来源才标可疑），
   **不校验来源** → 接受。

> 更正：先前写成"模型在 thought 里复述、被 `_review_observation_for_flag` 从观察文本捞到"
> 是不对的。该函数扫的是**工具输出**（`observation = self._stringify_observation(...)`，
> 433 行），不含 thought；那条路径本身是干净的。真正的漏口是**分析器**这条路。

后果：**第 1 步就"成功"退出，永远走不到计划里的后续步骤**（这也是前面多次
验证无法观察到 `dsh_task` 调用的直接原因），并且会把**别的题的 flag** 当成本题答案。

同源第二处：RAG 知识库 `data/.ctfagent_knowledge/knowledge_records.jsonl`
（61 条，其中 24 条带 `final_flag`）同样把历史 flag 注入注入面，机制相同。

**影响的只有既有解题链路，不影响 ①②③ 三条通道本身。**

候选修法（按性价比排序，均需产品决策，未擅自改）：

1. **采纳点加溯源自检（推荐首选，最小改动）**
   `autonomous_loop.py:492` 附近：分析器给的 `analysis['flag']` 必须能在**本步工具输出**
   （`observation`）里找到，才送 `_review_flag`；找不到就只当线索、不进候选。
   约 3-5 行。真 flag 必然出现在工具输出里，所以不误伤正常解题；
   视觉/OCR 场景的 flag 来自转录块，而转录块已拼进 `observation`（438 行），条件仍成立。

2. **方法卡的 flag 按题目作用域渲染（一行改动）**
   `method_learner.py:126-127`：仅当 `c['challenge_name']` 等于当前题名时才渲染 `flag=`，
   否则只渲染方法/工具链。保留同题重试的收益，消除跨题泄漏。

3. **注入面消毒 + RAG 作用域过滤（防御纵深）**
   - 拼 prompt 前对注入块（`_hermes_methods`、`rag_hits` 等）做 flag 遮蔽
     （`FLAG_RE` → 占位符）；**不遮蔽 `observation`**。
   - `RAGRetriever.retrieve` 按 `scope_key` / `challenge_name` 过滤：跨 scope 的记录
     剥离 `final_flag`，历史 flag 只作参考、永不进候选集。

不建议改 `validate_flag_candidate` 做来源感知：它是通用格式校验器、多处复用，
溯源自检应放在采纳点（即第 1 条）。

回归要求：反例（空壳题不再 success/出 flag）+ 正例（拿一道确实可解的题确认仍能解出），
修复后应做到**不关 RAG / 不关方法卡**也能跑正。

---

## 十、相关文件

| 文件 | 作用 |
|------|------|
| `mcp_keeygeen_tasks.py` | ① DSH→KeeYGeeN 任务下放 MCP server |
| `mcp_dsh_skills.py` | ③ DSH 技能只读桥（已修） |
| `ctfagent/tools/dsh_bridge.py` | ② KeeYGeeN→DSH headless 调用 |
| `ctfagent/orchestrator/pm_agent.py` | 注册 `dsh_task` |
| `ctf.cordis.yml` | DSH 的 5 个 MCP 客户端 |
| `/home/kali/.dsh/profiles/keey/` | headless profile（21 bundles） |
| `deploy/acceptance.cjs` | 24 项工作台回归验收 |
