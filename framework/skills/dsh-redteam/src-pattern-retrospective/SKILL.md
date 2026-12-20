---
name: src-pattern-retrospective
description: This skill should be used when the user needs to retrospectively summarize bounty/SRC hunting results into reusable vulnerability patterns, missed signal analysis, routing regression cases, account-matrix lessons, evidence gaps, platform-review outcomes, and next-round target selection heuristics.
metadata:
  risk: defensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - retrospective
    - routing
    - methodology
---

# SRC 模式复盘沉淀

用于一轮 SRC 挖掘、报告提交或路由回归后，把有效模式、失败原因和下轮优先级沉淀成可复用经验。重点不是记录流水账，而是提炼能提升下一轮命中率的模式。

## 1. 复盘维度

| 维度 | 复盘问题 | 产物 |
| --- | --- | --- |
| 命中信号 | 哪些字段/入口最终产生有效漏洞 | 信号词和路由权重 |
| 账号矩阵 | 哪些角色/租户组合最有价值 | 最小账号配置 |
| 业务链 | 哪些弱点串联后形成影响 | 链路模板 |
| 证据缺口 | 哪些报告被卡在证据不足 | 补证清单 |
| 平台反馈 | 审核接受、降级、重复的原因 | 口径调整 |
| 路由偏差 | 哪些任务误进 broad/tool skill | 回归测试用例 |

## 2. 可沉淀模式

- 参数模式：`tenantId`、`orgId`、`ids`、`export`、`role`、`status`。
- 功能模式：导出、审批、邀请、成员管理、文件预览、后台报表。
- 平台模式：Web 限制但 App / 小程序接口缺校验。
- 证据模式：必须用 B 账号对象归属 + A 账号变异请求 + 最终状态确认。
- 报告模式：链路报告优先于多个弱低危拆分。

## 3. 输出模板

```markdown
1. 本轮有效模式
| 模式 | 触发信号 | 成立条件 | 推荐专项 | 证据要求 |
| --- | --- | --- | --- | --- |

2. 本轮无效模式
| 线索 | 失败原因 | 是否保留 | 下轮处理 |
| --- | --- | --- | --- |

3. 路由回归补充
- 新增测试 prompt：
- expected skill：
- not_expected skill：
- 触发理由：

4. 下轮优先级
- P0：
- P1：
- P2：

5. 方法论更新
- 账号矩阵：
- 证据包：
- 平台口径：
- 停止条件：
```

## 4. 回写建议

- 新模式进入 `routing-test-cases.json`，用于长期路由回归。
- 高命中信号进入 `auto-specialty-routing-score` 的权重参考。
- 报告被降级的原因进入 `src-platform-policy-adapter`。
- 多次失败的分支进入 `src-failure-decision-tree`。
