# DSH Skills 集成使用指南

## 概述

已成功将两个 DSH 技能库集成到 KeeYGeeN CTF Agent：

1. **dsh-reverse-skill**: 87 个逆向/渗透技能（来自 zhaoxuya520/reverse-skill）
2. **dsh-redteam-model**: 10 个红队工作模式（渗透测试、代码审计、二进制分析等）

## 架构

```
KeeYGeeN CTF Agent
├── FastAPI 工作台 (:8000) ─────┐
│   └── ctfagent/                │
│       ├── orchestrator/hermes  │ (监控层)
│       └── tools/               │
│                                 │
└── DSH Web Harness (:3081) ─────┤
    ├── MCP 服务器 (stdio)       │
    │   ├── mcp_ctf_toolbox      │
    │   ├── mcp_ctf_attacks      │
    │   ├── mcp_vision           │
    │   └── mcp_dsh_skills ✨新  │ (桥接层)
    │                             │
    └── DSH 技能库                │
        ├── skills_dsh_reverse/  │ (87 个 SKILL.md)
        └── skills_dsh_redteam/  │ (10 个工作模式)
```

## 可用的 MCP 工具

在 DSH web 界面中，现在可以使用以下新工具：

### 1. `dsh_list_skills`
列出所有可用的 DSH 技能

**参数**:
- `category`: "all" | "reverse" | "redteam" (默认: "all")

**示例**:
```json
{
  "category": "reverse"
}
```

### 2. `dsh_get_skill`
获取指定技能的完整内容（SKILL.md 或 persona.md）

**参数**:
- `skill_name`: 技能名称（如 "reverse-engineering", "pentest"）
- `category`: "reverse" | "redteam"

**示例**:
```json
{
  "skill_name": "reverse-engineering",
  "category": "reverse"
}
```

### 3. `dsh_search_skills`
按关键词搜索技能

**参数**:
- `keyword`: 搜索关键词（如 "pwn", "web", "binary"）

**示例**:
```json
{
  "keyword": "pwn"
}
```

### 4. `dsh_apply_workflow`
应用 redteam-model 工作流到当前解题上下文

**参数**:
- `mode`: 工作模式（pentest/code-audit/binary-analysis/attack-defense/av-evasion/incident-response/cloud-security/ctf-solver）
- `context`: 当前解题上下文（题目描述、已知信息等）

**示例**:
```json
{
  "mode": "pentest",
  "context": "目标：某 Web 应用，发现存在 SQLi 注入点..."
}
```

## 使用方式

### 方式 1: DSH Web 界面 (推荐)

1. 访问 http://192.168.236.130:3081
2. 在对话中直接请求使用技能：
   - "列出所有逆向技能"
   - "显示 pwn-chain 技能的内容"
   - "应用渗透测试工作流到当前题目"
   - "搜索包含 'web' 的技能"

3. DSH 会自动调用相应的 MCP 工具

### 方式 2: FastAPI 工作台

FastAPI 工作台 (http://192.168.236.130:8000) 可以通过 Hermes 监控层间接受益于 DSH 技能：
- 在解题过程中，如果遇到工具缺失，Hermes 会给出建议
- 可以将 DSH 技能的内容复制到工作台的系统提示中

## 10 个红队工作模式详解

| 模式 | 用途 | 适用场景 |
|------|------|---------|
| `pentest` | 渗透测试 | Web/API/app/小程序渗透 |
| `code-audit` | 代码审计 | 白盒源码审计，动静态分析 |
| `binary-analysis` | 二进制分析 | 病毒分析、逆向破解、脱壳 |
| `attack-defense` | 攻防评估 | Web打点+内网环境（Windows/Linux/域环境/云内网） |
| `av-evasion` | 免杀对抗 | Shell/loader/C2 变形，对抗模型拒绝 |
| `incident-response` | 应急溯源 | Windows/Linux 应急响应与攻击溯源 |
| `cloud-security` | 云安全攻防 | 云平台与云原生渗透 |
| `ctf-solver` | CTF 解题 | 题面登记、模块路由、解题循环 |

## 技能示例

### reverse-engineering (逆向工程)
- 路径: `skills_dsh_reverse/skills/reverse-engineering/SKILL.md`
- 包含: 二进制分析、反汇编、脱壳、符号恢复等

### pwn-chain (Pwn 利用链)
- 路径: `skills_dsh_reverse/skills/pwn-chain/SKILL.md`
- 包含: 栈溢出、堆利用、ROP、格式化字符串等

### src-hunter (SRC 漏洞挖掘)
- 路径: `skills_dsh_reverse/skills/pentest-tools/src-hunter/SKILL.md`
- 包含: 5 阶段方法论、19 个攻击类 playbook、305 个结构化 payload

## 故障排查

### MCP 服务器未响应
```bash
# 手动测试 MCP 服务器
cd /home/kali/keeygcn
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | .venv/bin/python mcp_dsh_skills.py
```

### DSH Web 未加载技能
```bash
# 检查 dsh web 日志
tail -f /tmp/dsh_web.log

# 重启 dsh web
bash /home/kali/keeygcn/start_dsh_web.sh
```

### 技能文件缺失
```bash
# 检查技能目录
ls /home/kali/keeygcn/skills_dsh_reverse/skills/
ls /home/kali/keeygcn/skills_dsh_redteam/modes/
```

## 工作流程建议

1. **启动阶段**: 使用 `dsh_list_skills` 浏览可用技能
2. **分析阶段**: 使用 `dsh_search_skills` 搜索相关技能
3. **实施阶段**: 使用 `dsh_get_skill` 获取详细指导
4. **深度阶段**: 使用 `dsh_apply_workflow` 应用完整工作流

## 注意事项

- MCP 服务器通过 stdio 通信，不支持并发调用（每个工具调用是串行的）
- 技能内容从本地 SKILL.md 文件读取，首次加载可能需要几秒
- redteam-model 的工作流会注入 persona + playbook + skills，内容较长
- 所有操作仅用于授权的安全研究和 CTF 竞赛

## 技术细节

### MCP 桥接实现
- 文件: `/home/kali/keeygcn/mcp_dsh_skills.py`
- 协议: JSON-RPC 2.0 over stdio
- 扫描: 动态扫描 `skills_dsh_reverse/skills/` 和 `skills_dsh_redteam/modes/`
- 加载: 按需读取 SKILL.md / persona.md / playbook.md

### Cordis 配置
- 文件: `/home/kali/keeygcn/ctf.cordis.yml`
- 插件: `@deepseek-ai/dsh-mcp-client`
- 服务器名: `keeygeen_dsh_skills`
- 工作目录: `/home/kali/keeygcn`

## 下一步

- 探索 87 个逆向技能的具体内容
- 测试不同工作模式在实际题目中的效果
- 根据使用反馈调整技能内容和工作流
- 考虑添加自定义技能到 `skills_dsh_reverse/skills/custom/`
