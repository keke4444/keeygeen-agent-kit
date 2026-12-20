---
name: src-asset-value-prioritizer
description: This skill should be used when an authorized bounty/SRC/EduSRC/crowdsourced target has many assets or endpoints and needs business-value prioritization, scope-to-subject confidence, exposed attack-surface ranking, account and tenant relevance, reportability scoring, duplicate-risk triage, and first-round vulnerability queue ordering before specialized testing.
metadata:
  risk: offensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - bug-bounty
    - asset-prioritization
    - target-profiling
---

# SRC 资产价值优先级排序

用于赏金漏洞 / SRC / EduSRC / 众测项目资产很多、入口很多、用户没有明确说怎么测的场景。目标不是把所有资产平均测试，而是先把最可能形成可提交影响的资产排到前面。

## 1. 输入

优先接收：

- 项目规则、授权范围、主体名称、根域名、App / 小程序 / API 入口。
- 账号类型：普通用户、企业用户、商户、管理员、教师、学生、运营、代理商、租户管理员。
- 资产清单：域名、接口、前端路由、Swagger / OpenAPI、GraphQL、移动端接口、管理端、导入导出、云资源。
- 线索证据：页面截图、JS baseURL、source map、接口响应、错误信息、对象 ID、tenantId、role、orgId。

## 2. 价值维度

按 6 个维度打分：

| 维度 | 权重 | 高分信号 |
| --- | --- | --- |
| 业务关键性 | 25% | 账号、订单、支付、审批、教务、合同、发票、数据导出、后台 |
| 对象与权限密度 | 20% | userId、orderId、tenantId、orgId、roleId、fileId、ids 批量参数 |
| 可验证性 | 15% | 有 A/B 账号、可构造基线/变异请求、可确认最终状态 |
| 报告可提交性 | 15% | 范围清楚、主体归属明确、影响可截图、平台通常收该类型 |
| 攻击面暴露度 | 15% | API 文档、前端路由、移动端接口、GraphQL、导入导出、回调 |
| 重复与噪声风险 | 10% | 新系统、新入口、低曝光路径加分；常规弱口令/版本指纹降权 |

```text
资产价值分 = 业务关键性 25% + 对象与权限密度 20% + 可验证性 15% + 报告可提交性 15% + 攻击面暴露度 15% + 重复与噪声风险 10%

>= 85：P0，立即进入专项验证
70-84：P1，放入首轮队列
50-69：P2，作为辅助线索或串联材料
< 50：暂存，不占用首轮验证时间
```

## 3. 高价值资产类型

| 资产类型 | 优先级 | 常见专项 |
| --- | --- | --- |
| 登录 / 注册 / 找回 / 换绑 / SSO | P0 | `auth-login-testing`、`oauth-sso-testing` |
| 用户中心 / 组织 / 租户 / 成员管理 | P0 | `account-role-matrix-testing`、`business-logic-idor-testing` |
| 订单 / 支付 / 优惠券 / 退款 / 积分 | P0 | `payment-coupon-logic-testing`、`business-chain-vulnerability-testing` |
| 审批 / 工单 / 合同 / 发票 / 报表导出 | P0 | `business-logic-idor-testing`、`src-evidence-pack-builder` |
| Swagger / OpenAPI / GraphQL / source map | P0 | `api-frontend-asset-testing`、`graphql-api-security-testing` |
| 文件上传 / 预览 / 远程图片 / PDF 转换 | P1 | `file-uploads`、`ssrf-testing`、`high-risk-entry-chain-testing` |
| 云存储 / STS / AK/SK / 签名 URL | P1 | `cloud-storage-security-testing` |
| 老后台 / 测试环境 / 版本指纹 | P2 | `weak-asset-takeover-testing`、`fingerprint-batch-validation` |

## 4. 降权规则

以下资产不要抢占首轮 P0，除非有明确可提交影响：

- 纯静态官网、新闻页、帮助中心。
- 只有版本号但无法确认可利用或影响的组件指纹。
- 与授权主体关系不清的第三方 SaaS。
- 只有 403/404/默认页，没有登录态、对象 ID、业务接口或错误信息。
- 常见公开入口且没有新对象、新角色、新租户或新影响证明的重复线索。

## 5. 输出模板

```markdown
1. 资产优先级结论
   - P0：
   - P1：
   - P2：
   - 暂存：

2. 评分依据
   | 资产 | 业务关键性 | 权限/对象密度 | 可验证性 | 可提交性 | 暴露度 | 重复风险 | 总分 |
   | --- | --- | --- | --- | --- | --- | --- | --- |

3. 首轮专项队列
   - 资产：
   - 命中信号：
   - 推荐 skill：
   - 需要账号 / 证据：

4. 证据计划
   - 范围与主体归属：
   - A/B 账号或角色：
   - 基线请求：
   - 变异请求：
   - 最终状态证明：
```

## 6. 分流规则

- 资产很多但用户没指定测法 → 先用本 skill 排序，再进入 `auto-specialty-routing-score`。
- 命中 userId / tenantId / role / export / ids → `account-role-matrix-testing`。
- 命中订单 / 优惠券 / 退款 / 审批 / 状态机 → `src-business-chain-pattern-library` 与 `business-chain-vulnerability-testing`。
- 命中 Swagger / OpenAPI / GraphQL / source map → `api-frontend-asset-testing` 或 `graphql-api-security-testing`。
- 资产价值低但可能作为串联材料 → 交给 `business-chain-vulnerability-testing`，不要直接写成高危。

## 7. 证据原则

关键 URL、接口名、对象 ID、租户 ID、角色、基线/变异请求、响应差异和最终状态默认保留完整可审核版本。只有用户明确要求、平台规则要求，或出现无关第三方真实敏感数据且不影响复现时，才做最小化遮挡。
