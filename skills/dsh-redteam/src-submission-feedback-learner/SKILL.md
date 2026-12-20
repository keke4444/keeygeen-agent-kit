---
name: src-submission-feedback-learner
description: This skill should be used when an authorized bounty/SRC/EduSRC/crowdsourced submission receives platform feedback such as duplicate, information-insufficient, downgraded, out-of-scope, not accepted, requires more proof, or confirmed valid, and the team needs to classify the reason, extract evidence gaps, update platform-rule assumptions, generate follow-up proof tasks, and feed lessons back into routing-test-cases and future SRC workflow decisions.
metadata:
  risk: defensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - bug-bounty
    - submission-feedback
    - retrospective
---

# SRC 提交反馈学习器

用于报告提交后处理平台反馈，把“重复 / 信息不足 / 降级 / 不收 / 要求补充证明 / 确认有效”等结果转成可执行的补证据、路由修正、平台规则修正和下轮挖掘策略。它不是复盘闲聊器，而是把审核反馈反哺到证据门禁、平台口径和长期路由回归。

## 1. 反馈分类

| 反馈类型 | 含义 | 处理方向 |
| --- | --- | --- |
| CONFIRMED_VALID | 平台确认有效 | 沉淀有效模式、证据结构、标题口径和专项路由 |
| DUPLICATE | 已有相同或高度相似报告 | 提取差异化对象、链路、影响面；判断是否可补新影响 |
| INFO_INSUFFICIENT | 信息不足 / 证据缺失 | 回到 `src-evidence-quality-gate` 补范围、对象归属、对照、最终状态 |
| DOWNGRADED | 漏洞成立但评级降低 | 分析影响证据、利用条件、业务状态和平台评级偏好 |
| OUT_OF_SCOPE | 不在收洞范围或主体不清 | 补范围证明、主体归属或调整提交平台 |
| NOT_ACCEPTED | 不收该类型或危害不足 | 转平台规则矩阵，判断是否换平台、降级记录或停止 |
| NEED_MORE_PROOF | 要求补充证明 | 生成最小补证据清单，保留完整可审核证据 |

## 2. 必提取字段

每条平台反馈至少提取：

- 平台类型：企业 SRC / 众测 / EduSRC / CNVD / 内部安全平台。
- 反馈原文：保留关键审核理由，不要只写“被驳回”。
- 对应报告类型：越权、信息泄露、XSS、SSRF、云配置、供应链、认证等。
- 原始评级与平台评级：高危 / 中危 / 低危 / 忽略 / 重复。
- 平台给出的主因：重复、证据不足、范围问题、危害不足、类型不收、复现失败。
- 可验证缺口：缺范围证明、缺对象归属、缺基线/变异、缺响应 diff、缺最终业务状态、缺影响截图、过度遮挡。
- 可补与不可补：哪些证据能补，哪些因平台规则或对象状态无法补。
- 下轮路由调整：应提升哪个专项，降低哪个 broad skill，是否新增 routing regression case。

## 3. 反馈归因规则

### 信息不足

优先判断是否命中：

- 只给单次请求，缺基线/变异对照。
- 越权缺对象归属证明。
- 只有状态码或 `success`，缺最终业务状态。
- 影响只写推测，缺字段、截图、导出文件或权限变化证明。
- 关键请求、响应、对象 ID、租户 ID 或状态字段被遮挡到无法审核。

输出应路由回：`src-evidence-quality-gate`。

### 重复

优先判断是否存在新意：

- 是否是新接口、新角色、新租户、新对象类型。
- 是否从单点漏洞升级为业务链影响。
- 是否证明了此前重复报告未覆盖的最终状态或资产范围。
- 是否只是相同端点、相同参数、相同影响的重复提交。

没有新对象、新链路、新影响时，不建议强行重投。

### 降级

优先判断：

- 平台是否只认可已验证影响，不认可推测影响。
- 是否缺少真实业务状态变化。
- 是否需要账号角色、租户、资金、后台、云资源或批量影响证明。
- 报告标题是否夸大，导致审核按更严格标准核验。

需要同步到 `src-platform-policy-adapter` 修正评级口径。

## 4. 输出模板

```markdown
1. 反馈结论
- 反馈类型：CONFIRMED_VALID / DUPLICATE / INFO_INSUFFICIENT / DOWNGRADED / OUT_OF_SCOPE / NOT_ACCEPTED / NEED_MORE_PROOF
- 是否可补：可补 / 部分可补 / 不建议继续
- 建议下一步：补证据 / 换平台口径 / 降级记录 / 沉淀模式 / 停止

2. 平台反馈归因
- 平台原始理由：
- 核心原因：
- 与原报告证据的对应缺口：
- 是否属于平台规则偏好：

3. 补证据任务
- 必须补：
- 建议补：
- 不再补：

4. 路由与规则反哺
- 应回到的 skill：`src-evidence-quality-gate` / `src-platform-policy-adapter` / `src-failure-decision-tree` / `src-pattern-retrospective`
- 应新增/更新的 routing-test-case：
- 平台规则矩阵应修正：
- 下轮专项优先级调整：

5. 可复用经验
- 有效证据模式：
- 失败模式：
- 下次提交前必须检查：
```

## 5. 不默认脱敏原则

处理平台反馈时，关键报告证据、请求、响应、对象 ID、租户 ID、状态字段、截图和审核原文默认保留完整可分析版本。只有用户明确要求、平台规则要求，或出现无关第三方真实敏感数据且不影响复盘与复现时，才做最小化遮挡。
