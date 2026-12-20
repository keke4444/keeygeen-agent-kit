# KeeYGeeN Agent 控制插件

在 DSH 当前会话里切换 DSH Agent 与真实本地 Agent，提交任务并查看、停止任务。

## 使用

1. 在新会话选择 KeeYGeeN CTF Agent、PentestGPT 或 PentestAgent。
2. 新会话首页点击“Agent 控制”；已有消息的会话使用同名页签。
3. 选择执行引擎并保存。运行中的 DSH 或本地任务禁止修改执行配置。
4. 任务统一在普通对话输入框发送；本地模式通过私有模型适配器转交后端，面板不再提供重复提交表单，DSH 不再为该轮调用外部模型作答。
5. 单 KeeYGeeN 本地模式使用真实 `/api/chat` 对话接口，直接回传后端回答，同一 DSH 会话映射固定后端 conversation_id，后续消息保留历史，不再把日常问题创建成 CTF 题目。
6. DSH 模式可调用会话工具 `local_agent_call`，取得 KeeYGeeN 回答作为工具结果，再继续作答。该工具使用本地后端自己的环境与凭证。
7. 后端进入后台执行时，等待会话终态；已关联的旧任务及单 CLI 使用状态与 timeline/日志读取最终结果。审批仍保持等待，超时和未知结果不自动重交。三合一仍保留独立规划与监控，不因本次修复改成 DSH 调度。
8. 已知限制：原有 KeeYGeeN `/api/chat` 可能返回空回答或模型错误，桥接如实报错；HTTP 等待取消不保证同步中断后端正在进行的模型请求。后端会话后台任务的进度与停止仍受原接口能力限制。

验证：真实浏览器本地模式两轮回答（身份介绍及上一轮问题回忆）成功；DSH 模式调用本地工具后得到真实 KeeYGeeN 自述并继续总结成功。对话与结果等待专项 19 项测试通过。

## 三个本地 Agent 共用模型

Agent 控制中的统一模型区与执行引擎开关独立。来源有：后端原配置、本地 OpenAI 兼容模型服务、自定义 API、跟随当前 DSH 会话模型。可填写 Base URL、API Key、协议、模型 ID、上下文窗口和最大输出 Token，获取模型列表或手填模型，再测试和保存。

- 密钥存 DSH credentials reference `KEEYGEEN_SHARED_MODEL_API_KEY`，公开状态只返回已配置与否；后端只拿 localhost 代理 Token。
- 统一代理只监听 `127.0.0.1:3093`，提供 Chat Completions 与 Responses，保留函数工具调用与结构化输出。跨协议流式响应会先等待完整上游结果再转换，不保证逐 Token 延迟。
- KeeYGeeN 保存时使用真实运行时重载接口。PentestGPT 新进程使用 Codex 自定义 provider、模型与上下文配置；PentestAgent 新进程使用 LiteLLM 模型环境和 ModelConfig Token 配置。每个新进程读取受保护的统一 runtime JSON。
- 保存统一模型前检查三个后端的活动任务。存在执行中/待批准任务时拒绝切换，不终止用户任务；当前部署保持原配置，因现有 KeeYGeeN 活动任务阻止启用。
- 最大输出 Token 由代理强制传递给上游。上下文窗口应用于 PentestGPT 与 PentestAgent 的上下文管理；代理不宣称做了精确 Token 计数，KeeYGeeN 云接口没有同等原生窗口参数。
- “本地模型服务”指可从 Docker 容器访问的 OpenAI 兼容服务；容器内 `127.0.0.1` 不代表 Windows 宿主机。
- 跟随 DSH 使用 Host 端解析的提供商/模型。没有可用原生 API 凭证时，可走 DSH llm 服务；未实现的严格结构化输出会明确报错，不伪装兼容。
- 可切回原后端配置，Host 首次应用前保留 owner-only 原配置备份。

验收：共享设置8项、代理20项、路由3项测试通过；真实界面字段/模型测试/错误显示通过。独立代理3094的实际客户端测试：KeeYGeeN返回OK、PentestAgent返回OK、PentestGPT Codex返回结构化 `{\"reply\":\"OK\"}` 且toolActivity为空，代理统计3次请求并使用同一模型及256输出额度。独立测试未改用户全局模型配置；统一配置整套启用被现有活动任务保护拦截，因此不声称已替用户启用。

## 实际能力

| 后端 | 调用方式 | 模型 | Prompt | 停止 |
|---|---|---|---|---|
| KeeYGeeN | 单 Agent 使用 `POST :8000/api/chat` 持续对话；组三合一解题仍用 `/api/local-solve` | 对话模型由后端配置；解题任务支持模型名 | 对话传递原始消息，解题附加 operator prompt | 已关联解题任务可取消；后台对话不保证即时中断 |
| PentestGPT | `POST :8085/api/tasks`，mode=pentestgpt | 后端 CLI 自管 | 最大 800 字符，超限明确拒绝 | 停止指定任务；审批仍由后端控制 |
| PentestAgent | 同上，mode=pentestagent | 后端 CLI 自管 | 最大 800 字符 | 停止指定任务进程组 |

- “跟随 DSH”仅指 KeeYGeeN 的模型名称，不传 API Key 或 baseURL。
- DSH 模式的会话 Prompt 是额外提示段，保留预设已有提示。
- 工具清单直接读取 Kali 容器 PATH 和已知 Agent 虚拟环境 bin 目录中的真实可执行文件，显示名称与路径，可搜索；不执行扫描到的程序，不把“已安装”冒充“Agent 已接入”或“执行已验证”。后端没有逐工具开关接口，清单只读。
- DSH 附件尚未桥接；本地模式发送包含附件的消息会明确拒绝。
- 本地执行由后端独立管理环境和权限，不继承 DSH 文件沙箱。
- 本地任务不复制全部工具轨迹到 DSH 的原生轨迹日志；DSH 对话保存交接回执，完整执行记录由后端保存，面板显示状态和摘要。
- 收到停止回执只表示停止请求已发送，不代表线程即时退出。
- 提交超时且结果未知时保留 `submission-unknown`，不自动重试以避免重复任务。

## 渗透模式：一个预设 + 一个 MCP

原先的 KeeYGeeN / PentestGPT / PentestAgent / 二合一 / 三合一 五个预设，已合并成**一个预设** `keeygeen-pentest`（[KeeYGeeN] 渗透模式），由**一个** MCP 服务——**KeeYGeeN Pentest MCP**——暴露，`mode` 参数负责选路线。

| mode | 谁规划 | 谁执行 |
|---|---|---|
| `pentestgpt` | PentestGPT | PentestGPT |
| `pentestagent` | PentestAgent | PentestAgent |
| `duo` | DSH（当前模型）拆解派工 | PentestGPT + PentestAgent |
| `trio` | 三个后端各自规划 | KeeYGeeN + PentestGPT + PentestAgent（DSH 只监控） |
| `keeygeen` | KeeYGeeN | KeeYGeeN（连续对话） |

一个 MCP server 挂一次，五个通用动词，`mode` 在调用时选：

```
mcp__keeygeen_pentest__pentest_ask       对话或执行（keeygeen 走真实连续对话）
mcp__keeygeen_pentest__pentest_dispatch  只下发不等待，拿 runId
mcp__keeygeen_pentest__pentest_status    读真实状态
mcp__keeygeen_pentest__pentest_result    读结果，可等最多 30 秒
mcp__keeygeen_pentest__pentest_stop      请求停止（不等于进程已退出）
```

每次调用必须带 `scopeId`＝本会话 sessionId（系统提示注入，禁止虚构）和 `mode`。模型按任务自己选路线：用户点名就照办，说「都上」用 `trio`，要 DSH 安排分工用 `duo`，单点问题用单 Agent。

**这个预设保持普通 DSH 对话**——不再拦截消息、不再注入固定回复、不再走私有模型路由；本地 Agent 只经 MCP 工具调用。

纪律（写进 persona，也在工具描述里）：回执不等于完成；`pending_approval` 如实报告且不自动批准；提交结果未知先查 status 不盲目重发；`stop` 只是请求；输出必须区分「运行状态」与「验证结论」。

架构：`mcp-server.js`（stdio JSON-RPC，五个工具）→ `mcp-bridge.js`（`127.0.0.1:3101/action`，Bearer token，仅 loopback）→ `mcp-invoke.js`（把 `mode`+动词 映射到 `GroupCoordinator` / `KeeYGeeNConversation`）→ 真实后端。

## Kali 官方 MCP：mcp-kali-server

除 KeeYGeeN Pentest MCP 外，渗透模式还挂载 Kali 官方的 **mcp-kali-server**，用于需要自己精确跑命令的场合。

安装：`apt install mcp-kali-server`（已装 `0.0~git20260317.00154c0-0kali3`）。

它是两层：

| 层 | 命令 | 作用 |
|---|---|---|
| API 服务器 | `kali-server-mcp --ip 127.0.0.1 --port 5000` | 真正执行命令的 HTTP 服务 |
| stdio 桥 | `mcp-server --server http://127.0.0.1:5000` | DSH 侧 MCP，把工具调用转发给 API |

API 由 supervisor 单元 `kali-mcp-api` 常驻（宿主机 `config/conf.d/40-kali-mcp-api.conf`，容器重建自动恢复）。

**工具（12 个，前缀 `mcp__mcp-kali-server__`）**

`nmap_scan`、`gobuster_scan`、`dirb_scan`、`nikto_scan`、`sqlmap_scan`、`wpscan_analyze`、`enum4linux_scan`、`metasploit_run`、`hydra_attack`、`john_crack`、`server_health`、`execute_command`

`execute_command` 可跑任意 shell 命令（nmap、nxc、curl、wget 等）。

**分工**：要让本地 Agent 自己思考作战，用 `mode`；要自己精确控制某条命令的输出，用 mcp-kali-server。

**边界**：这些命令以容器 root 权限真实执行并对外发包，只对用户明确授权的目标使用。API 只监听 127.0.0.1，容器外无法直接访问。

## 存储与安装

会话配置和任务句柄保存在 `$DSH_HOME/keeygeen-agent-control.json`，凭证不写入该文件。8085 的 Panel Token 仅由 Host 从 `/home/kali/.pentest-panel-token` 读取。

部署目录位于 Kali 持久卷对应的 `/home/kali/dsh/local-plugins/local-agent-control/keeygeen-agent-control`。使用官方 `dsh plugin --profile web add <绝对包路径>` 安装，通过官方插件管理器应用。无需重启整个 DSH。

当前 DSH 版本热更新中残留旧 Client 图时，插件使用公开 `clientModules.rebuilt()` 刷新**本插件历史目录**中的兼容副本；不会改动 DSH 内置包。整进程下次启动后按正式包元数据加载。

## 验证记录

运行时实测（2026-10-30，容器 keeygeen，DSH 0.2.1-rc.2）：

- 插件测试 `node --test`：**107 项全通过**（含 `mcp-server.test.js` 7 项、`mcp-invoke.test.js` 18 项）。
- 预设清单（`agentPresets/list`）：`standard / ptc / minimal / cordis / keeygeen-ctf / pentestgpt / pentestagent / keeygeen-pentest`，共 8 个；旧的 `keeygeen-duo`、`keeygeen-trio` 已移除。
- 失败插件条目：**0**（此前 `experimental-inspector` failed 导致整页 boot 失败，已在 profile patch 中 `disabled: true` 并重启验证）。
- MCP 工具面：`pentest_ask / pentest_dispatch / pentest_status / pentest_result / pentest_stop`；`mode` enum＝`pentestgpt, pentestagent, duo, trio, keeygeen`。
- 桥接：`127.0.0.1:3101` 监听中；错误 token 返回 **403**；未知 scope 返回真实的 `SCOPE_NOT_FOUND`（不伪造成功）。
- 真实浏览器：在「渗透模式」会话里模型列出五个工具与四个 mode，并实际调用 `mcp__keeygeen_pentest__pentest_status · trio`，Host 侧写入 run 记录——证明 MCP → 桥接 → 协调器整链可用。
- 早期接入验收（仍有效）：KeeYGeeN 两会话连续对话成功；PentestGPT 得 `pending_approval`，取消后 `rejected`；PentestAgent 得 `running`，停止后 `stopped`；三合一曾取得三个后端回执。

以上仅覆盖**接入与调度**正确性，没有重新跑 TSecBench v1，也没有评测三个后端的解题/渗透质量。

## 已知问题

- `experimental-inspector`（NodeJS 诊断）在本容器里会 fatal 崩溃，并使整页 boot 失败，已在 `$DSH_HOME/profiles/web/cordis.patch.yml` 里禁用。需要 DevTools 时再单独排查。
- 部分历史会话记录中仍有 `running` / `pending_approval` 的旧任务（来自早期测试），Stop 需要用户在面板或 MCP 里显式发起。

开发源文件：`index.js`（Host）、`host-mcp.js`（发行入口，与 index.js 同内容）、`mcp-server.js`（stdio MCP）、`mcp-bridge.js`（loopback 桥）、`mcp-invoke.js`（mode 分派）、`client.js`（UI）、`adapter.js`（HTTP 适配）。
