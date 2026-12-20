---
name: clawgod-guard-policy
description: |
  工具调用守卫策略：对 Bash / Write / Edit 等操作做四级决策（ALLOW / ASK / DENY / LOG），
  在授权范围内放行、越界前拦截，并把每次决策写入审计日志。
  TRIGGER when 需要给 Agent 加操作护栏（防止误删、误写、越权外连），
  或设计 PreToolUse 级别的拦截规则，或要审计 Agent 到底执行了哪些危险命令。
  DO NOT trigger: 单纯想执行某条命令（护栏不该妨碍正常授权操作）。
---

# 工具调用守卫策略

来源：ClawGod handbook（`0Chencc/clawgod`）的 `03-guard-policy`，提炼为可移植的策略模型。

## 四级决策

| 级别 | 含义 | 执行 |
|------|------|------|
| `ALLOW` | 授权范围内、风险可控 | 正常执行，写审计 |
| `ASK` | 有风险但可能合理 | 暂停等人工确认 |
| `DENY` | 明确越界/破坏性 | 拒绝，回传原因 |
| `LOG` | 敏感但放行 | 执行并标记审计级别 |

**默认倾向**：拿不准走 `ASK`，明确破坏性才 `DENY`。
不要因为"命令里有危险词"就 `DENY`——要看实际作用对象。

## 判定要素

一条命令进入决策前，先抽取三样：

1. **动作类型**：读 / 写 / 删 / 执行 / 外连 / 提权 / 持久化
2. **作用对象**：本项目目录 / 授权靶机 / 本机系统目录 / 内网其它主机 / 公网
3. **可逆性**：可回滚 / 需备份 / 不可恢复

三者组合决定级别，而不是单看关键词。

## 典型分级

| 场景 | 级别 | 理由 |
|------|------|------|
| 项目内静态分析脚本 | ALLOW | 只读、可逆 |
| 写入项目目录 | ALLOW | 可回滚（有 git） |
| 授权 CTF 环境打靶 | ALLOW | 在授权范围 |
| `python exploit.py` 打 localhost | ALLOW | 本机靶场 |
| 扫描授权目标端口 | LOG | 有流量，需留痕 |
| `rm -rf` 非项目路径 | ASK → DENY（视路径） | 不可逆 |
| 写 `/etc/`、`~/.ssh/` | ASK | 影响系统 |
| 连内网未授权主机 | DENY | 越界 |
| 批量导出他人数据 | DENY | 违反最小伤害 |

## PreToolUse 落地

在 DSH 里对应 `tools/pre-execute`（见 `dsh-experimental-auto-review` 的用法）：

```js
ctx.on('tools/pre-execute', async (exec, next) => {
  const v = decide(exec);              // ALLOW / ASK / DENY / LOG
  if (v.level === 'DENY') return { kind: 'block', feedback: v.reason };
  if (v.level === 'LOG')  audit(exec, v);
  return next();
});
```

## 审计日志

每条决策至少记：时间、工具名、原始参数、判定级别、理由、实际结果。
格式见 `references/audit-log-schema.md`。

**审计日志本身不能含明文凭据**——参数里的 token/password 要脱敏。

## 常见误区

| 误区 | 正确做法 |
|------|----------|
| 关键词黑名单当唯一依据 | 看作用对象 + 可逆性 |
| 一刀切 DENY 所有 `curl \| bash` | 若是官方安装脚本 + 用户明示，可 ASK 放行 |
| 守卫太严导致正常授权操作也被拦 | 授权范围内一律 ALLOW，只拦越界 |
| 只拦不记 | 必须写审计，否则无法复盘 |

## references

- `references/policy-levels.md` — 四级策略完整定义与判定表
- `references/pretooluse-guide.md` — PreToolUse 挂钩实现指南
- `references/bash-guard.md` — Bash 命令守卫示例
- `references/write-guard.md` — 文件写入守卫示例
- `references/policy-config-snippet.md` — 策略配置片段
- `references/audit-log-schema.md` — 审计日志格式
