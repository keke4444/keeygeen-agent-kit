---
name: src-platform-policy-adapter
description: This skill should be used when the user needs data-driven adaptation of bounty/SRC/EduSRC/CNVD/crowdsourced findings to platform rule matrices, accepted and rejected impact categories, severity vocabularies, evidence requirements, duplicate-risk and information-insufficiency checks, report titles, remediation language, and submission-ready wording without changing the verified technical facts.
metadata:
  risk: defensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - bug-bounty
    - reporting
    - platform-policy
---

# SRC 平台规则数据化适配

用于同一个已验证漏洞在不同赏金 / SRC / EduSRC / CNVD / 众测平台中的规则化适配。核心不是改技术事实，而是把“收不收、按什么等级收、证据缺什么、怎么写更容易审核”结构化成可复用的平台规则矩阵。

## 1. 平台规则矩阵

| 平台类型 | best_fit_when | accepts | usually_rejects | evidence_required | impact_preference |
| --- | --- | --- | --- | --- | --- |
| 企业 SRC | 单一企业资产、业务闭环、账号/订单/租户/后台影响明确 | 越权、认证绕过、敏感信息泄露、后台权限、资金/订单/优惠券业务逻辑、云资源误配置 | 无实际影响的 Header/CORS、纯版本暴露、Self-XSS、不可复现弱口令猜测、只停留在前端按钮 | 范围证明、账号角色证明、基线请求、变异请求、响应差异、最终业务状态、修复建议 | 真实业务影响、服务端权限缺陷、对象归属错误、可复现状态变化 |
| 众测平台 | 审核流转快、同类重复多、需要短路径证明 | Web/API/App/小程序高可复现漏洞、越权、信息泄露、上传、SSRF、SQLi、XSS、业务逻辑 | 证据链长但状态不清、环境依赖过强、只有扫描器输出、缺少最终状态、重复率高的低影响问题 | 简短标题、复现步骤、关键请求响应、截图点位、影响截图、去重说明 | 审核效率、最小验证链、截图与请求一一对应、可快速确认危害 |
| EduSRC | 教育主体、学校/教务/科研/招生/学生教师数据归属明确 | 学生/教师/教务数据越权、统一身份认证绕过、教务系统信息泄露、招生/科研系统权限问题 | 仅学校官网静态页问题、低影响前端缺陷、非教育主体资产、无法证明数据主体 | 学校主体归属、系统用途、账号角色、数据主体、基线/变异请求、最终数据或状态证明 | 教育业务影响、学生/教师/教务数据、统一身份、跨学院/跨角色边界 |
| CNVD | 通用产品、通用系统、组件版本、多个部署主体或行业影响 | 通用组件漏洞、产品级认证绕过、RCE、SQLi、任意文件、默认配置高危、可泛化影响 | 单企业业务逻辑、只影响定制化页面、缺版本/厂商/产品信息、无法证明通用性 | 产品/厂商/版本、影响范围、漏洞点、复现环境、PoC、修复方案、通用影响说明 | 通用性、影响面、版本范围、厂商归属、可复现技术根因 |
| 内部安全平台 | 已知责任团队、整改闭环、资产归属和业务优先级明确 | 代码缺陷、配置缺陷、权限模型缺陷、日志告警缺口、平台治理问题 | 无责任边界、无法落地整改、只有现象没有根因、影响不可量化 | 责任系统、根因、影响面、复现证据、修复项、验证方式、回归建议 | 可落地修复、责任团队分派、风险优先级、长期治理价值 |

## 2. 数据化字段

适配时把平台规则拆成以下字段，便于自动判断和复盘：

```json
{
  "platform_type": "enterprise_src | crowdsourced | edusrc | cnvd | internal_security",
  "best_fit_when": [],
  "weak_fit_when": [],
  "accepts": [],
  "usually_rejects": [],
  "evidence_required": [],
  "impact_preference": [],
  "severity_vocabulary": [],
  "duplicate_risk": [],
  "info_insufficient_risk": [],
  "title_pattern": "主体 + 漏洞类型 + 已验证影响",
  "evidence_order": ["scope", "precondition", "baseline", "mutation", "diff", "final_state"],
  "redaction_policy": "keep complete auditable key evidence by default; minimal masking only when user or platform explicitly requires it"
}
```

字段解释：

- `best_fit_when`：这个发现适合投到该平台的条件。
- `weak_fit_when`：不建议投到该平台的原因。
- `accepts`：平台通常认可的漏洞类型或影响类别。
- `usually_rejects`：高概率被判低危、重复、不收或信息不足的模式。
- `evidence_required`：提交前必须补齐的证据项。
- `impact_preference`：平台更认可的影响表达方式。
- `severity_vocabulary`：平台常用等级口径，例如严重/高危/中危/低危，或产品级/业务级/配置级。
- `duplicate_risk`：同类洞重复率高时需要补充的新证据、新对象、新影响或新链路。
- `info_insufficient_risk`：可能被退回“信息不足”的证据缺口。

## 3. 平台选择决策

按已验证事实选择提交平台，不为了适配而改变事实：

1. **单企业业务影响明确**：优先企业 SRC 或众测平台。
2. **教育主体和教务/学生/教师数据明确**：优先 EduSRC。
3. **通用产品、组件、版本、多主体部署影响**：优先 CNVD。
4. **只服务内部整改、责任团队和修复闭环**：优先内部安全平台。
5. **同一漏洞可投多个平台**：先按对象归属和平台规则判断主平台，再生成不同口径版本；不要重复提交不符合规则的平台。

评分建议：

```text
平台适配分 = 规则命中 35% + 证据完整 30% + 影响偏好匹配 20% + 重复/退回风险 15%

>= 85：推荐提交
70-84：可提交，但先补证据或调整口径
50-69：弱适配，只作为备选或内部记录
< 50：不建议投该平台
```

## 4. 适配检查项

每次报告适配检查：

- 标题是否包含主体、漏洞类型、已验证影响。
- 漏洞类型是否命中目标平台 `accepts`。
- 是否命中平台 `usually_rejects`，如果命中，是否有更强业务影响或链路证据抵消。
- 影响是否能映射到平台认可类别：敏感信息、越权、接管、资金、后台、云资源、通用产品影响。
- 证据是否按审核习惯排序：范围 → 前置条件 → 基线 → 变异 → 最终状态。
- 关键请求、响应、截图和状态证据是否保留完整可审核版本；仅在用户或平台明确要求时最小化遮挡。
- 是否避免夸大：只写已验证能力，不写未验证推断。
- 修复建议是否对应根因：鉴权、对象归属、状态机、最小权限、日志告警、产品版本修复。

## 5. 输出模板

```markdown
1. 平台适配结论
- 推荐提交平台：
- 备选平台：
- 不推荐平台及原因：
- 平台适配分：
- 规则命中：
- 主要退回风险：

2. 平台规则命中
- accepts 命中：
- usually_rejects 命中：
- impact_preference 命中：
- severity_vocabulary：
- duplicate_risk：
- info_insufficient_risk：

3. 证据缺口
- 范围证明：
- 账号 / 角色 / 对象归属：
- 基线请求：
- 变异请求：
- 响应差异：
- 最终业务状态：
- 通用产品 / 版本 / 厂商信息（CNVD 适用）：

4. 报告正文适配
- 推荐标题：
- 推荐等级：
- 等级理由：
- 需要强化：
- 需要弱化：
- 需要保留完整证据：
- 仅在用户或平台明确要求时最小遮挡：

5. 修复建议口径
- 服务端鉴权：
- 对象归属 / 租户隔离：
- 业务状态机：
- 产品版本 / 配置：
- 日志告警：
```

## 6. 常见降噪

- 不把“前端可见按钮”当作权限问题证据，必须有后端请求和最终状态。
- 不把“能访问 URL”当作越权，必须证明对象不归属当前账号。
- 不把“响应 success”当作成功，必须确认页面、查询接口、导出文件或业务状态。
- 不把多个弱点拆成多个低危，能串联出业务影响时用链路报告。
- 不把企业定制业务逻辑硬套 CNVD，除非能证明通用产品、版本和多主体影响。
- 不把平台口径适配理解为改事实；只调整证据顺序、标题、等级理由和修复语言。
