---
name: src-evidence-quality-gate
description: This skill should be used when an authorized bounty/SRC/EduSRC/crowdsourced finding has evidence collected but needs a strict quality gate before submission, checking scope proof, account and role proof, object ownership, baseline and mutated requests, response diff, final business-state proof, impact evidence, over-redaction risk, and blocking gaps that would cause information-insufficiency or duplicate rejection.
metadata:
  risk: defensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - bug-bounty
    - evidence-quality
    - reporting
---

# SRC 证据质量门禁

用于已验证线索转提交材料前的硬性证据质检。它不是报告润色器，而是判断证据是否足够让审核方复现、确认对象归属、确认最终业务状态，并避免“信息不足 / 证据缺失 / 过度遮挡 / 重复无新意”退回。

## 1. 门禁结论

每个发现必须先给出门禁状态：

| 状态 | 含义 | 处理 |
| --- | --- | --- |
| PASS | 证据足以提交 | 进入 `src-submission-readiness-checker` 和 `src-platform-policy-adapter` |
| BLOCKED | 缺少关键证据，提交高概率被退回 | 先补证据，不建议提交 |
| NEEDS_MORE | 可提交但有明显补强项 | 补强后再进入提交前审核 |
| DOWNGRADE | 漏洞成立但影响证据不足 | 降级描述或转为弱影响报告 |
| DUPLICATE_RISK | 同类重复风险高且缺少新对象/新链路 | 补充差异化证据或换平台口径 |

## 2. 必查证据项

| 证据项 | 必要性 | 检查点 | 常见失败 |
| --- | --- | --- | --- |
| 范围证明 | 必须 | 域名、系统、接口、App、小程序、云资源是否在项目范围 | 只给 URL，无法证明主体归属 |
| 账号 / 角色证明 | 必须 | A/B 账号、角色、租户、组织、权限差异是否清楚 | 没有说明账号身份和权限边界 |
| 对象归属证明 | 越权必需 | orderId/userId/tenantId/fileId 等对象属于谁 | 只能访问对象，不能证明对象不归属当前账号 |
| 基线请求 | 必须 | 正常账号、正常对象、正常权限下的请求与响应 | 只有变异请求，没有正常对照 |
| 变异请求 | 必须 | 修改了哪个参数、身份、对象、状态或租户字段 | 没标出修改点 |
| 响应差异 | 必须 | 状态码、字段、业务数据、错误信息差异 | 只写 success，无字段差异 |
| 最终业务状态 | 必须 | 页面、查询接口、导出文件、订单状态、权限变化是否确认 | 响应成功但业务没变化 |
| 影响证据 | 必须 | 数据、权限、资金、后台、云资源、通用产品影响 | 只写推测影响 |
| 修复指向 | 建议 | 是否能对应鉴权、对象归属、状态机、配置、版本修复 | 修复建议泛化 |
| 完整审核证据 | 必须 | 关键请求、响应、截图是否保留完整可审核版本 | 关键 URL/参数/对象 ID/响应差异被过度遮挡 |

## 3. 阻塞规则

以下情况应输出 `BLOCKED`：

- 无法证明目标资产在授权范围或平台收洞范围内。
- 越权类发现缺少对象归属证明。
- 只有单个请求，没有基线/变异对照。
- 只有 `success` 或状态码，没有最终业务状态证明。
- 影响只停留在推测，没有截图、响应字段、导出文件或状态变化支撑。
- 关键证据被打码到审核方无法复现或判断。
- CNVD 类报告缺少产品、厂商、版本或通用影响证明。

## 4. 质量评分

```text
证据质量分 = 范围证明 15% + 账号/对象归属 20% + 基线/变异对照 20% + 响应差异 15% + 最终状态 20% + 影响与修复指向 10%

>= 90：PASS
75-89：NEEDS_MORE
60-74：DOWNGRADE 或 DUPLICATE_RISK
< 60：BLOCKED
```

## 5. 输出模板

```markdown
1. 门禁结论
- 状态：PASS / BLOCKED / NEEDS_MORE / DOWNGRADE / DUPLICATE_RISK
- 证据质量分：
- 是否建议提交：
- 主要阻塞点：

2. 必查证据
- 范围证明：有 / 缺 / 需补强
- 账号 / 角色证明：有 / 缺 / 需补强
- 对象归属证明：有 / 缺 / 需补强
- 基线请求：有 / 缺 / 需补强
- 变异请求：有 / 缺 / 需补强
- 响应差异：有 / 缺 / 需补强
- 最终业务状态：有 / 缺 / 需补强
- 影响证据：有 / 缺 / 需补强
- 完整审核证据：有 / 缺 / 过度遮挡

3. 补证据清单
- 必须补：
- 建议补：
- 可不补：

4. 退回风险
- 信息不足风险：
- 重复风险：
- 危害不足风险：
- 不在范围风险：

5. 下一步路由
- 证据已够：进入 `src-submission-readiness-checker`
- 需要平台口径：进入 `src-platform-policy-adapter`
- 验证卡住：进入 `src-failure-decision-tree`
```

## 6. 不默认脱敏原则

关键请求、响应、截图、对象 ID、租户 ID、状态字段、导出结果、回连日志和最终状态证明默认保留完整可审核版本。只有用户明确要求、平台规则要求，或出现无关第三方真实敏感数据且不影响复现时，才做最小化遮挡。
