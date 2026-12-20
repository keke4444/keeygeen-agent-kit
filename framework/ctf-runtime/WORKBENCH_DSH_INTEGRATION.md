# KeeYGeeN 工作台内嵌 DSH Harness

## 用户可见结构

工作台左侧导航（原有项全部保留，新增两项）：

```
任务总览 / Agent 对话 / CTF 工具箱 / WP / Hermes 监控 / DSH Harness
```

- **Hermes 监控**：右侧内容区显示 Hermes 状态（真实数据）。
- **DSH Harness**：右侧内容区嵌入 DSH；左侧导航保持可见可点。

面板挂载在左栏的兄弟节点 `<main>` 内（`position:absolute; inset:0`），
左栏 232px 与顶栏始终可见。
不是浮动按钮、不是弹窗、不是新标签页。

### 交互模型（点击左栏即切换，不需要先"返回工作台"）

| 操作 | 行为 |
|------|------|
| 点「DSH Harness」/「Hermes 监控」 | 面板显示对应内容，左栏高亮切到该项 |
| 点「任务总览 / Agent 对话 / CTF 工具箱 / WP」 | **面板自动收起**，回到对应工作台视图 |
| 点「返回工作台」 | 等价于收起面板（保留的显式关闭入口） |

早期版本有个缺陷：面板以 absolute 盖住 `<main>`，点原有导航项时 React 虽然已经
切换了底层视图，但面板没被收起，用户看到的仍是面板，表现为"点了没反应、必须按
返回工作台"。修法是在 `<aside>` 上挂**捕获阶段**的委托监听，点到非扩展导航项
（`[data-keey-ext]` 之外）时先 `hidePanel()` 并清掉扩展项的 `active`，
保证视图切换前面板已收好。

切走再切回**不会重建 iframe**（按 `data-knx-src` 比对 token 是否变化），
因此 DSH 的会话状态、滚动位置、已打开的对话都会保留；只有 DSH 重启导致
token 变化时才重载。

实测（`deploy/acceptance.cjs`）：始终只有一个导航项处于 active，
点原有项后扩展项不残留高亮。

## 实现位置（仅一处后端改动）

`ctfagent/web/server.py`

| 内容 | 说明 |
|------|------|
| `_DSH_NAV_JS` | 注入 SPA 的导航扩展脚本（原生 DOM，无框架依赖） |
| `home()` / `spa_index()` | 主页与 SPA 兜底路由注入该脚本，刷新/深链接后菜单仍在 |
| `/api/hermes-status` | Hermes 面板数据源 |
| `/api/dsh-url` | DSH 入口地址（含一次性 token） |
| `/dsh`、`/dsh/` | 兼容入口，302 重定向回工作台 |

前端源码（React）未随仓库提供，只有 `console/frontend/dist` 编译产物，
因此采用运行时注入；**bundle 未被修改**。

---

## DSH 侧修复记录（本次实际解决的问题）

### 问题 1：DSH 以 root 运行，读到了错误的 profile ★ 主因

自建 `keeydsh.service` 时漏写 `User=`，systemd 默认以 root 启动，于是 DSH 从
`/root/.dsh/profiles/web` 读取 profile —— 那里只有 2 个默认 bundle（`dsh-base`、
`dsh-web-app`）、0 个依赖；而真实安装的红队/逆向插件 profile 在
`/home/kali/.dsh/profiles/web`（21 个 bundle）。

后果：DSH 界面只有核心插件，红队功能全部消失。

修复：unit 补上 `User=kali`、`Group=kali`、`Environment=HOME=/home/kali`。

验证：客户端插件由 58 个增至 67 个，其中外部插件 9 个；插件 API 由 404 变 200。

### 问题 2：DSH 0.1.0-rc.6 缺插件依赖的宿主服务

第三方插件把路由注册写在 `ctx.inject(["connection","settings"], …)` 内，并检查
`typeof connection.fetch?.register === "function"`。旧版 `0.1.0-rc.6` 没有该宿主
服务，回退分支 `connection.rpc.handle(...)` 抛错后被 `catch` 吞掉，导致静默不注册。

修复：升级 DSH 到 `0.1.6-alpha.2`（`0.1.5-rc.2` 起即提供
`HostConnectionService`，含 `get fetch() => { register }`）。

### 问题 3：DSH 0.1.5+ 要求浏览器 token 认证

新版首页未带 token 时返回 401。unit 增加
`StandardOutput/StandardError=append:/home/kali/.dsh/dsh-web.log`，
KeeYGeeN 的 `/api/dsh-url` 从该日志读取最新 token 并拼出入口地址；
面板每次打开都重新取（重启后 token 会变）。

### 问题 4：10 个红队预设"加载失败"

报错：`row "workflow-worker-thread" names a plugin that cannot be resolved:
@deepseek-ai/dsh-workflow-worker-thread`。

0.1.6 已移除该包，由 `@deepseek-ai/dsh-workflow-ptc` 取代（config 完全相同：
`provider: spawn`）。已把 10 个预设的该行改名，原文件留有 `.bak-<时间戳>`。

修复脚本：`deploy/fix-preset-workflow-row.mjs`（幂等，支持 `--apply`，先预演）
校验脚本：`deploy/check-preset-rows.mjs`（扫描预设引用的全部包名）

> 注意：`check-preset-rows.mjs` 以 profile 目录为解析基准，而升级后新包只在
> dsh-app 侧存在、profile 侧没有对应符号链接，因此会把 `dsh-workflow-ptc` 报成
> 未解析——那是误报。以 DSH 界面是否还显示"加载失败"为最终判据。

### 问题 5：DSH 会话报「DeepSeek Messages request failed (404)」

现象：新会话发消息即失败，界面显示
`本轮运行失败 DeepSeek Messages request failed (404) HTTP_404`。

排查结论（`dsh-llm-deepseek/lib/index.js:3034`）：

```js
const baseURL = config.baseURL
  ?? environment?.get('DEEPSEEK_BASE_URL')?.value        // ← 命中这里
  ?? (protocol === "messages" ? "https://api.deepseek.com/anthropic"
                              : "https://api.deepseek.com");
```

DSH 的 DeepSeek provider 默认 `protocol: "messages"`，本该用 Messages 根
`https://api.deepseek.com/anthropic`（`messagesApiRoot()` 会自动补 `/v1`，即
`/anthropic/v1/messages`）。但 `keeydsh.service` 通过 `EnvironmentFile` 继承了
KeeYGeeN 的 `.env`，其中 `DEEPSEEK_BASE_URL=https://api.deepseek.com/v1` 是给
KeeYGeeN 自己的 OpenAI 兼容客户端用的；该值一旦存在就会覆盖 DSH 的协议默认值，
于是请求打到 `https://api.deepseek.com/v1/messages` → 404。

实测对照（同一 key，同一台机）：

| 端点 | 结果 |
|------|------|
| `POST /v1/messages` | 404 |
| `POST /messages` | 404 |
| `POST /anthropic/v1/messages` | **200** |
| `POST /v1/chat/completions` | 200 |
| `POST /v1/models` | 200（`deepseek-flash`、`deepseek-v4-pro`） |

即上游与密钥都正常，纯粹是 base 路径不匹配。

修复：在 profile 的用户 patch 层
`/home/kali/.dsh/profiles/web/cordis.patch.yml` 显式钉住 Messages 根，
不再受共享 `.env` 影响（**未改动 `.env`**，KeeYGeeN 自身不受影响）：

```yaml
- id: llm-deepseek
  config:
    baseURL: https://api.deepseek.com/anthropic
```

（也可在 unit 里用 `UnsetEnvironment=DEEPSEEK_BASE_URL` 让 DSH 回落到协议默认值；
这里选显式配置，单一事实来源更清楚。仓库副本：`deploy/profile-cordis.patch.yml`。）

顺带：`settings.yaml` 的 `agent-presets.default` 曾被改成 `cordis`（创造模式），
已恢复为 `standard`（原值），原文件留有 `.bak-<时间戳>`。

---

## 服务与端口

| 单元 | 作用 | 用户 | 端口 |
|------|------|------|------|
| `keeydsh.service` | `dsh web`（含 `--patch ctf.cordis.yml`、trusted-host） | kali | 127.0.0.1:3080 |
| `keeydsh-fw.service` | 局域网转发 `fw_3081.py` | kali | 0.0.0.0:3081 |
| `keeyserver.service` | KeeYGeeN FastAPI | （原有） | 0.0.0.0:8000 |

三者均 `enabled`（开机自启）与 `Restart=always`。

CLI 参数顺序有讲究：`--patch` 属于启动器参数，必须排在 app 参数之前，否则
0.1.6 报 `unknown option '--patch'`：

```bash
dsh web --patch /home/kali/keeygcn/ctf.cordis.yml --trusted-host ... --no-open
```

常用命令：

```bash
sudo systemctl status keeydsh keeydsh-fw
sudo systemctl restart keeydsh keeydsh-fw
journalctl -u keeydsh -n 50
```

---

## 验收结果（Playwright / Edge headless，对已部署实例）

`deploy/acceptance.cjs`，17 项断言全部通过：

- 原有 4 项导航保留；新增 2 项出现在左栏
- DSH 面板打开时左栏仍可见（宽 232），面板起点 x=232 未遮挡导航
- 面板打开状态下仍可点击左栏切换到 Hermes 监控
- Hermes 显示真实统计（0 运行中 / 9 已完成 / 15 任务总数 / 120s / 600s）
- DSH iframe 真实渲染（`#root` 内部 76205 字节）
- 「返回工作台」关闭面板，工作台内容恢复
- 面板打开时点「任务总览 / Agent 对话 / CTF 工具箱 / WP」各自都能自动收起面板
  并回到对应工作台视图（4 项分别断言）
- 点原有导航项后扩展项不再残留 active 高亮
- 切走再切回未重建 iframe（保留 DSH 会话状态），DSH frame 仍在

合计 24 项断言，FAILURES: 0。

红队功能（在 KeeYGeeN 面板内实测）：

- 设置页出现 **MCP 工作台**、**红队模型管理**、内置插件、已归档会话 等页签
- Agent 预设页出现 10 个自定义预设，均正常加载：
  redteam 安全研究员、资产测绘、攻防评估、免杀对抗、二进制分析、
  云安全攻防、代码审计、CTF 解题、应急溯源、渗透测试
- 插件 API `POST /api/dsh-mcp-studio/status` 返回 200 与真实数据

模型与预设端到端（浏览器实测，非仅配置检查）：

- 默认预设（standard）新会话发 "say hi in one word" → 正常回复，界面显示
  `已思考 / Hi / 用量 29.1K tok / 1 轮 1 步 · 182 tok/s`，无失败提示。
- 切换预设到 **CTF 解题模式**（ctf-solver，自定义红队预设）后再发消息 →
  模型以该角色作答：说明自己是 ctf-solver 智能体、以平台回显或本地 check
  验证过的 flag 为唯一交付标准；期间 `auto-advance` 插件触发「开工三登记」
  提醒、agent 实际读取工作区文件后给出结论。
  本次运行 `RUN FAILED MARKER PRESENT: false`。
- 即整链可用：模型 → 预设 → 红队插件 → agent 循环。

KeeYGeeN 的 4 个 MCP 覆盖层（toolbox / attacks / vision / dsh-skills）在新版
组合树中仍在，且本次修复**未改动共享 `.env`**，KeeYGeeN 自身的 LLM 配置不受影响。

---

## 已知问题与遗留

- **升级痕迹**：`/home/kali/keeygcn/dsh-app.bak-rc6`（约 360M）是升级前备份，
  确认无误后可删除。
- `/home/kali/.dsh/profiles/node_modules` 下有约 112 个悬空符号链接（升级删包
  留下）。当前不影响运行，未清理。
- 未实现 `/dsh` 路径的反向代理（DSH 大量使用根绝对路径 `/assets`、`/plugins`、
  `/api` 与 WebSocket，代理需重写整个运行时）。当前为 iframe 直连 3081 + token。
- DSH 面板内各功能页（Redteam Manager、AttackAtlas、Stage Gate 等）本次仅验证
  到"预设加载成功、页签出现、插件 API 返回真实数据"，**未逐项走完每个功能**。
- `deploy/` 下的第三方 `deploy.mjs --check` 只校验磁盘文件，不校验 DSH 是否真的
  加载——它会在功能完全不可用时仍报 OK，不要用它判断功能可用性。
