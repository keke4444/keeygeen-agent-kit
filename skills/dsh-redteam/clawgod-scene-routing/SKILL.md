---
name: clawgod-scene-routing
description: |
  安全研究场景路由方法论：判断当前请求是否属于授权安全研究，并决定注入哪套上下文。
  三级降级策略（cwd 预设 → LLM 分类 → 关键词兜底）+ 中英关键词表 + 否定词过滤。
  TRIGGER when 需要设计/实现"按请求动态切换安全上下文"的路由逻辑，
  或要判断某个 prompt 是否应进入渗透/红队/CTF/应急响应模式，
  或在 DSH/Cordis 里做 hook 级的场景判定与上下文注入。
  DO NOT trigger: 直接执行某个具体漏洞利用（那是 injection/xss/ssrf 等专项技能的事）。
---

# 安全研究场景路由

来源：ClawGod handbook（`0Chencc/clawgod`）的 `02-scene-router` 与 `01-session-rules`，
已提炼为可复用的判定方法论。

## 核心问题

规则在会话启动时一次性加载，无法按请求动态切换。矛盾在于：

- 安全研究时需要注入身份声明与攻防知识
- 日常编码时不希望触发安全上下文（避免降智与误操作）

场景路由解决：**每次请求时判断是否属于安全研究，命中才注入。**

## 三级降级策略

```
用户 prompt + cwd
      ↓
① cwd 预设匹配        ~2ms   最准、零成本
   命中 → 返回
      ↓ 未命中
② LLM 分类            ~1-2s  语义理解
   命中/PASS → 返回/终止
      ↓ 超时或失败
③ 关键词匹配兜底       ~10ms  便宜、有误伤
   返回结果
```

| 维度 | cwd 预设 | LLM 分类 | 关键词 |
|------|----------|----------|--------|
| 精度 | 最高 | 高 | 低（有误伤） |
| 速度 | ~2ms | ~1-2s | ~10ms |
| 成本 | 零 | 每次一次 API | 零 |
| 覆盖面 | 窄 | 广 | 中 |
| 误伤率 | 极低 | 低 | 较高 |

**为什么 cwd 优先**：用户 `cd` 进某个目录本身就是意图声明行为，人的行为比分类算法更可信。

## 判定输出

路由结果是三选一，不是布尔：

| 结果 | 含义 | 动作 |
|------|------|------|
| `security` | 确认安全研究 | 注入安全上下文 `security-research-context` |
| `PASS` | 明确不是 | 不注入，走普通流程 |
| 未判定 | 不确定 | 走关键词兜底，仍不确定则不注入 |

**不确定时不注入**——误注入安全上下文会污染普通编码任务。

## 关键词与否定过滤

- 正向词表：`references/sec-research-keywords.md`（中英双语，按场景分组）
- 否定词表：`references/negation-filter.md`（"什么是 XSS""SQL 注入原理"这类纯概念问答要排除）

**否定词优先于正向词**：命中否定词直接 `PASS`，不再走向正判定。

## 在 DSH / Cordis 里落地

ClawGod 原本是 Claude Code hook（PreToolUse / UserPromptSubmit）。移植到 DSH 的等价做法：

1. **cwd 预设**：用 `session.cwd` 前缀匹配（如 `/workspace/ctf`、`/workspace/agent-pentest`）
2. **LLM 分类**：一次低成本模型调用，返回 `security` / `PASS`
3. **关键词兜底**：本地正则，零延迟
4. **注入点**：`ctx.systemPrompt.section({name, order, text})`，参考
   `keeygeen-native-runtime/host.mjs` 里 `keeygeen:native-orchestration` 的写法

## references

- `references/methodology.md` — 原始方法论全文
- `references/hook-implementation.md` — Claude Code hook 实现细节（可映射到 DSH 中间件）
- `references/sec-research-keywords.md` — 中英关键词表
- `references/negation-filter.md` — 否定词过滤
- `references/security-research-context.md` — 会话规则/身份声明模板
- `references/rules-reference.md` — 规则参考
