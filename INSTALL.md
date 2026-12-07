# 安装说明

> 给人和 AI agent 的安装清单。**照抄命令即可，不需要读 `rules/` 或 `skills/` 里的任何内容。**

---

## 快速安装（推荐）

```bash
# 方式 A：一条命令（需先 clone 或解压）
node install.mjs

# 方式 B：npm 全局安装
npm i -g https://github.com/keke4444/purge-core2.git
purge install --host all --preset full
purge mcp install --host all
```

装完得到两个命令：`purge`（命令行）、`purge-mcp`（MCP server）。

---

## 安装做了什么

| 步骤 | 动作 | 写到哪里 |
|---|---|---|
| 1 | 检测 Node 版本与包完整性 | 只读 |
| 2 | 检测本机装了哪些 agent | 只读 |
| 3 | 注入工作契约到 agent 规则文件 | `~/.dsh/AGENTS.md`、`~/.claude/CLAUDE.md` 等 |
| 4 | 写 MCP 配置 | `~/.claude.json`、`~/.cursor/mcp.json` 等 |
| 5 | 自检 | 只读 |

每一步都会打印实际写了哪个文件。原有内容会被保留——注入的内容包在 `<!-- purge-core:begin -->` 和 `<!-- purge-core:end -->` 之间，只动这一块。

---

## 验证安装成功

```bash
purge tool list          # 应输出「共 60 个工具：」
purge-mcp --selftest     # 应输出「✓ 全部工具 schema 合法、名称唯一」
purge status             # 应列出各 agent 的注入状态
```

三条都正常就是装好了。

---

## 参数

```bash
node install.mjs --check             # 只检查环境与影响面，不写任何文件
node install.mjs --no-rules          # 只配 MCP，不碰 agent 规则文件
node install.mjs --no-mcp            # 只注入规则，不写 MCP 配置
node install.mjs --preset lite       # 用精简版规则（默认 full）
node install.mjs --host claude,codex # 只处理指定 agent
node install.mjs --uninstall         # 撤销：摘块 + 摘 MCP 配置
```

---

## 故障排查

**`purge` 提示「无法加载文件 ... 未对文件进行数字签名」**

Windows PowerShell 执行策略拦截了 `.ps1` 包装脚本。三个办法任选：

```powershell
purge.cmd tool list                                          # 用 .cmd 版本
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned           # 放开当前用户
node "$env:APPDATA\npm\node_modules\purge-core2\cli\purge.mjs" tool list   # 直接用 node
```

**`purge` / `purge-mcp` 命令找不到**

PATH 没刷新。重开终端。或确认 npm 全局 bin 目录在 PATH 里：

```bash
npm prefix -g      # Windows 通常是 %APPDATA%\npm
npm root -g        # 包本体位置
```

**某个 agent 注入后没反应**

```bash
purge hosts        # 看每个 agent 读哪个规则文件
purge where        # 让工具告诉你该往哪注入
```

规则文件是**新会话**生效——重开该 agent 才有用。另外注意 DSH 的用户级规则在 `~/.dsh/AGENTS.md`，不是 `~/AGENTS.md`。

**MCP 连不上**

```bash
purge mcp status                    # 看配置写到哪了
node mcp/server.mjs --selftest      # 看服务端本身能不能跑
```

手写配置时用绝对路径，别用相对路径：

```bash
node -e "console.log(require('path').join(require('child_process').execSync('npm root -g').toString().trim(),'purge-core2','mcp','server.mjs'))"
```

**想彻底卸掉**

```bash
node install.mjs --uninstall    # 摘规则块 + 摘 MCP 配置
npm uninstall -g purge-core2    # 删包
rm -rf ~/.purge                 # 删数据（可选，是你的测试记录）
```

---

## 手动配置 MCP（没有 `mcp install` 目标的客户端）

以 DSH 为例，在 `cordis.patch.yml` 里加：

```yaml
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
```

`args` 里的路径用 `npm root -g` 拼出来，必须是绝对路径。

---

## 环境要求

- **Node ≥ 18**（唯一依赖，不需要 npm install 任何东西）
- 操作系统：Windows / macOS / Linux 都行
- 不需要网络（安装完成后运行也不联网）

真正的扫描工具（nmap / nuclei / fscan 等）不在这个包里，需要单独装。`purge tool preflight` 会告诉你缺什么。
