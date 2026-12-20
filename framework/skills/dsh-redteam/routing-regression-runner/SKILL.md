---
name: routing-regression-runner
description: This skill should be used when the user needs long-term LDSK skill routing regression, prompt-level route simulation, expected/not_expected collision checks, broad/reference downgrade validation, tool explicit-only validation, or maintenance of routing-test-cases for full security skill installations.
metadata:
  risk: defensive
  source: ldsk-92-plus
  author: ldsk
  tags:
    - security
    - routing
    - regression-testing
    - skills
    - automation
---

# LDSK 长期路由回归

目标：在全量安装 LDSK 安全研究 skill 后，用长期可维护的 prompt-level case、expected / not_expected 断言、冲突消解规则和质量阈值，持续防止自动路由退化、误触发和 broad skill 抢占专项。

## 1. 适用场景

- 新增、删除、恢复或重命名 skill 后，需要确认路由清单和索引不失效。
- 修改 `SKILL.md` description 后，需要确认自动触发信号仍清晰。
- 发现 Claude Code 识别数量异常、skill 不展示、路由误命中。
- 全量安装后需要验证：默认入口、专项优先、工具 explicit-only、bug-hunter 边界、broad/reference 降权。

## 2. 回归对象

- `skills/<skill-name>/SKILL.md`：frontmatter `name` / `description` 是自动路由核心。
- `routing/curated-security-skills.json`：高优先级安全核心。
- `routing/extended-security-skills.json`：扩展安全能力池。
- `routing/routing-test-cases.json`：长期 prompt-level 回归用例。
- `ROUTING_INDEX.md`：人类审查分层和冲突消解规则。
- 项目根 `CLAUDE.md`：安装目录中的路由提示。

## 3. 用例设计原则

1. **每个新专项至少 1 个正向 case**：prompt 明确包含技术信号，expected 包含目标 skill。
2. **每类冲突至少 1 个负向 case**：安全任务不得落到 `bug-hunter`；具体漏洞不得落到 broad/reference。
3. **工具 explicit-only**：只有 prompt 明确点名工具时，expected 才包含工具型 skill。
4. **平台优先**：Azure/GCP/K8s/AD/AWS 等平台信号应优先平台型 skill。
5. **公共靶场 / 授权语境**：case 使用公开靶场、CTF、本地实验、授权账号，不主动扫描真实第三方目标。
6. **可解释**：每个 case 记录 type、public_simulation、expected、可选 not_expected。

## 4. 回归矩阵

| 类别 | 正向断言 | 负向断言 |
| --- | --- | --- |
| 默认安全任务 | `ldsk-src` | 不直接 broad/reference 抢占 |
| 漏洞专项 | XSS/SQLi/SSRF/IDOR/上传/GraphQL | 不落到通用 scanner |
| 工具型 | Burp/ffuf/sqlmap/Metasploit/Semgrep | 未点名工具时不触发工具 skill |
| 平台型 | Azure/GCP/AWS/K8s/AD/WordPress/Laravel | 不用泛云 skill 抢深度专项 |
| 代码审计 | SAST/variant/GHA/supply-chain | 不落到普通 bug |
| 普通 bug | `bug-hunter` | 不触发安全审计 skill |
| broad/reference | web-security/top-web only for checklist | 具体 PoC 不走 broad |

## 5. 维护流程

1. 新增 skill：先写清晰 description，必须以 “This skill should be used when ...” 或中文等价触发语说明场景。
2. 更新 routing 清单：curated / extended 只记录真实存在的 skill name。
3. 更新 `ROUTING_INDEX.md`：把 skill 放到唯一主层级，避免 unassigned。
4. 增加 `routing-test-cases.json`：正向 case + 必要负向 collision case。
5. 运行基础校验：确认所有 SKILL.md 有 name/description。
6. 运行 routing lint：确认 curated 存在、description 无占位/过短/重复。
7. 同步安装目录：source、`.claude`、`.codex` 保持一致。
8. 清理 transient：不把 test results、pycache、临时日志留在 skill 文档或安装目录。

## 6. 输出格式

```markdown
1. 本轮变更范围
2. 新增 / 修改 skill
3. 路由清单变化
4. 回归用例变化
5. 验证结果
6. 剩余风险与后续建议
```

## 7. 失败分支

- **识别数量少于目录数量**：优先检查 description 过短、占位符、多行 YAML、重复描述、非标准触发语。
- **broad skill 抢占**：降低 broad description 的具体漏洞词密度，在 CLAUDE.md / ROUTING_INDEX 强化降权。
- **工具 skill 误触发**：在工具型 skill 和路由索引中明确 explicit-only。
- **安全审计落到 bug-hunter**：强化 `bug-hunter` 边界和 negative case。
- **新增 skill 未命中**：增强 description 中的技术关键词、平台名、典型任务词和使用边界。
