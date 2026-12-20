# KeeYGeeN DSH 原生协作运行管理 0.7.0

两个预设共用调度与生命周期能力：**【KeeYGeeN】多 Agent 协作**、**【KeeYGeeN】多Agent 渗透**。后者另外加载红队技能与知识库；前者保持通用任务分工。DSH 主会话、普通 DSH 子会话、Teams 队友和三种原生后端是不同的身份系统。

## 开始持续任务

在现有 Kali DSH Web 中新建会话，选择以上任一预设，并选择可用的 DSH 聊天模型。原生 worker 仅允许会话使用完全权限且无逐项审批，受限权限会明确拒绝启动。

对于明确要求“一直、持续、直到完成”的长任务，调用：

```json
{"action":"start","objective":"完成用户授权任务，并以产物和实际回执验收","maxRounds":256}
```

工具名为 `native_team_cycle`。明确的人类持续任务消息也可触发启动；普通问答不会自动建立长期任务。主会话闲置后，循环以默认 60 秒间隔检查并补一个续跑输入，不等待所有子 Agent 结束。主会话忙碌或已有待处理输入时，不重复排队。

暂停：`native_team_cycle(action=pause)`；完成：`action=complete` 并提供 `evidence`。用户中止、执行错误、最大输出或总轮次预算耗尽会暂停。暂停/完成撤回插件尚未领取的自动消息，并在步骤准入时过滤失效消息，保留人工输入。重启保留状态但不自动重启任务；须用户明确继续或部署者提供明确授权的恢复计划。

DSH 自带目标驱动与主循环共用目标状态；合计自动轮次达到主循环预算时也会暂停目标，避免另一驱动绕过预算。没有金额/token 费用总预算；不要把持续运行理解成无限执行。

## 正确选择消息入口

| 对象 | 派工 | 续聊/汇报 | 验收与释放 |
|---|---|---|---|
| 普通 DSH 子会话 | `subagent` / `subagent_fork` | `native_subagents_send(agentId=子会话UUID)`，也可用于子会话向直接父级汇报 | `native_team_cycle(review_child)`，随后复用或 `release_child` |
| Teams 具名队友 | `spawn_teammate` | `send_message(target=队友名字)` | 共享任务板按 revision 收口；复用名字，历史名单容量不是活跃并发 |
| 原生实例 | `native_agents_dispatch` | `native_agents_steer` 更新当前轮；`native_agents_send` 排下一轮 | `native_agents_result/events` → `native_agents_review` → 复用或 `native_agents_release` |

不要将普通子会话 UUID 传给 Teams 的 `send_message(target=...)`。0.7.0 为普通子会话提供独立名称的工具，避免两个同名工具的参数混用。

子会话结束后仍可按原 ID 冷恢复。修复了旧插件将 Cordis `ctx.inject()` 返回的 Fiber 当函数调用，导致冷恢复被包装为 `NOT_RESUMABLE` 的缺陷。对确切的准入前冷恢复失败最多重试一次，且先核实持久化父子关系；错误保留脱敏诊断。

## 三个原生后端

- `keeygeen`：KeeYGeeN CTF + 渗透通用执行 Agent；适合需要 CTF 原生工具链或综合执行能力的任务。
- `pentestgpt`：渗透、Web、Pwn 等专项 Agent，适合独立调查、交互推进或复核；Supervisor/Executor 自动流程只有实际调用 `run_pentest` 才算启动。
- `pentestagent`：渗透、Web、Pwn 等专项 Agent，保留自主 terminal/MCP/RAG 执行能力。

三个后端能力可以重叠，不绑定排他领域。DSH 根据当前目标自行决定是否调用、调用谁、如何拆分和编写每个任务的 prompt；本插件不预置固定人数、分工或子任务 prompt。

三者现在都可在自己的执行任务内调用 `native_agents_dispatch/list/wait/result/events/send/steer/publish/cancel` 再派子任务。PA 使用实例级公开 Tool API；PG 工具进程通过私有 Unix socket 转发到父 worker。socket 为 0600、目录 0700，能力令牌逐轮更新，结束/取消后失效；无额外 TCP 端口。Node 侧绑定真实 owner/parent 身份，模型不能传入另一个会话的身份。

默认原生执行并发 3，子任务最大深度 3，每父任务最多同时保有 8 个活动子任务。已完成历史不占子任务名额，同一实例可续聊超过 8 轮。父任务返回或取消时，未收尾的原生后代仍会被停止；子任务结果不脱离父任务无限驻留。

DSH spawn/fork 最大深度均为 3，活跃子树容量 16；Teams 历史名单上限 64。以上不是靶场容器名额，不能据此启动 16 个或 64 个目标容器。

## 监控、验收与复用

原生终态或阶段报告在活动主循环中自动向精确 owner 发送去重通知，忙碌主会话在下一步接收，闲置主会话被唤醒。暂停的会话不会被插件重启。

如需 DSH 监控子会话，让它有限时地监控明确 runId：在真实 live 父子能力及持久目录关系验证后，`native_agents_list/wait/result/events` 可读取祖先的原生任务。该权限只读；dispatch/send/steer/cancel/review/release 仍限制精确 owner，不向子会话开放祖先写权限。

DSH 子任务需记录验收证据；失败、中断、未知终态只能返工，不能直接 accept。原生 accept 要求真实最终结果及证据引用。**验收记录表示调用者已检查，不是独立语义评分器。** `completed`、工具 exit=0、Agent 报 SOLVED 都不能证明平台已全部完成。

释放只作用于已空闲 worker/子会话执行资源，历史、产物和可恢复身份保留；正在执行或排队时拒绝释放。原生 idle worker 没有自动 TTL，需通过释放工具主动清理。

## 任务、租约与多 Flag

`native_task_contract` 提供以下本地契约检查：

- define：目标、执行者、角色、截止时间和验收条件。
- acquire/release：按题目分值、当前进度和实际平台资源动态安排并记录在线、离线、验证任务；契约不设类别固定名额。唯一题目/租约归属；释放须确切的关闭/释放回执及证据。
- status：返回当前各类别的 `allocationUsage` 和任务进展，不提供默认配额。
- platform：按 `is_completed=true` 或 `correct_flag_count==total_flag_count>0` 判定全部完成，1/4 仍为 partial。
- pre_submit：停止或未知容器状态不能通过提交前检查。
- route：连通性 → 完整协议 → 小批量验证，才允许扩大并发。
- hypothesis：同一假设三次失败需改变假设，任务目标仍保留。
- hint：记录成本、预期收益与授权；工具不消费 Hint。

`native_benchmark_verify` 只读查询 `/openapi/v1/challenges`，独立读取题目真实分值（平台提供 `total_score`/`points` 时）、Flag 计数及 `container_status`；分值缺失或字段冲突时返回未知，不作推断。凭证来自运行环境或当前工作区内的私有 env 文件，不作为工具参数，也不回显。20 秒超时与调用取消合并，流式响应上限 4MiB。它不 start/submit/close/hint。

**边界：**契约值默认标为调用方提供的平台回执；只有只读验证器实际读到的平台数据才有独立观测权威。契约检查不会拦截任意 Bash 中手写的 HTTP 请求，也不能撤销已经发生的远端操作。Verifier 对同一题的独立租约采取保守互斥，需要主控交接资源。

## 工具安装与权限

安装器在本容器设置 `kali` 的 sudo 入口并先通过 `visudo -cf` 校验，允许已授权的 Agent 自行安装、实测工具，不再向子任务重复传密码。仅改容器，不改 Kali VM 的 sudo 配置；所有子 Agent 仍继承会话权限门槛。托管评测无公网，提交镜像必须预装依赖，不能依赖运行中 apt/pip/GitHub 下载。

原生自定义卡片保持移除，仍由 DSH 默认工具块展示；Agent 控制面板保留。新预设修订应在新建或明确恢复后的会话验证，不能把旧子会话历史当成新修订已生效的证据。

## 验证与部署

0.7.0 在 Kali 的实际 DSH 0.2.1-rc.2 依赖环境测试。受控模型夹具不调用公网模型或评测靶机，验证主会话在子任务未结束时继续、监控读取父任务、结果回传、同 UUID 冷恢复复用。Python 夹具覆盖真实 stdin 反向 RPC、独立 PG 工具进程、Unix 权限、取消、超时与清理。

```bash
node --test *.test.mjs
python3 -m unittest test_native_bridge.py test_install_recovery.py
```

插件路径：`/home/kali/dsh/local-plugins/keeygeen-native-runtime`。运行记录：`/home/kali/.dsh/keeygeen-native`。安装器 `--runtime-only` 恢复 `/opt/keeygeen-cli` 的 Python 覆盖及容器 sudo 配置，已有 entrypoint 会在启动时调用它。更换 Host 模块后需重启 keeydsh-web。

部署前检查主会话与原生 run；只为已授权的仍在运行任务写一次性恢复计划。过去已结束的评测不会自动重启。回滚使用部署清单对应的备份文件恢复插件和 Python 目标，再重启服务；状态和旧产物保留。

## TSecBench 托管边界

现有 Kali Web 运行环境不等于托管提交镜像。官方要求上传包最多 3GiB、运行资源 8 核16G/20G总存储，启动后自动执行，网络只走白名单模型网关，动态凭证从 env 注入，禁止携带题目专属历史答案与解法。当前镜像、可写层及 bind mounts 必须另做干净构建和实测；本版本没有导出、瘦身、上传或提交镜像，也没有擅自切换模型服务商。

## 2026-11-07：预设精简

当前只保留 DSH 原生 standard / ptc / minimal / cordis，以及 keeygeen-pentest（多 Agent 协作）、keeygeen-pentest-ops（多Agent 渗透）。

CTF、PentestGPT、PentestAgent 的直接对话预设及直连模型适配器已退役，不再注册 native_agent_run，也不再拦截对话模型去调用直连适配器。三个执行后端仍可由两个协作模式通过 native_agents_dispatch 调用。后端配置面板、实例管理、历史记录与产物保留。

共享 RAG 保留在 /home/kali/keeygcn/data/rag-shared，知识源、索引和已有工具不受预设清理影响。

旧直接会话通过追加 agent-preset/selected 事件迁到协作模式；原始日志已备份，正文保留。不要把备份目录作为插件源重新加载。默认新建模式为多 Agent 协作。
