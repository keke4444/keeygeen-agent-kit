---
name: src-business-chain-pattern-library
description: This skill should be used when an authorized bounty/SRC/EduSRC/crowdsourced finding contains weak signals that need to be mapped into reusable business-vulnerability chain patterns such as frontend-to-API-to-IDOR, role-to-approval bypass, coupon-to-payment abuse, upload-to-stored-impact, export-to-data-leakage, tenant-isolation bypass, and evidence-driven report escalation.
metadata:
  risk: offensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - bug-bounty
    - business-logic
    - attack-chain
---

# SRC 业务链模式库

用于把多个弱信号串成可验证、可提交、可复盘的业务漏洞链。它不是泛化漏洞清单，而是把 SRC 常见“单点危害不强”的线索映射到业务流程、权限边界、最终状态和报告证据。

## 1. 适用场景

- 前端路由、source map、API 文档、移动端接口暴露了隐藏业务入口。
- 单个接口只返回 `success`，但可能影响订单、审批、导出、状态或租户数据。
- A/B 账号、角色、租户、组织之间存在对象访问或状态变更差异。
- 支付、优惠券、积分、退款、审批、导入导出需要从流程层面验证。
- 漏洞单点评级不足，需要证明业务链影响，而不是夸大未验证危害。

## 2. 核心链路模式

| 模式 | 典型信号 | 验证重点 | 常用专项 |
| --- | --- | --- | --- |
| 前端暴露 → 隐藏 API → 越权导出 | source map、baseURL、export、ids | 接口归属、对象归属、导出内容、最终文件 | `api-frontend-asset-testing`、`account-role-matrix-testing` |
| 普通用户 → 角色参数 → 管理操作 | role、isAdmin、permission、menu | 角色差异、纵向越权、状态变更 | `auth-login-testing`、`business-logic-idor-testing` |
| 租户 A → tenantId 改写 → 租户 B 数据 | tenantId、orgId、corpId | 租户归属、隔离边界、跨租户最终状态 | `account-role-matrix-testing` |
| 订单创建 → 金额/优惠券变异 → 支付状态 | amount、couponId、discount、callback | 基线订单、变异请求、最终金额/状态 | `payment-coupon-logic-testing` |
| 审批流 → 状态机跳转 → 未授权通过 | status、step、approve、workflow | 前置状态、非法跳转、最终业务状态 | `business-logic-idor-testing` |
| 上传/预览 → 存储型影响 → 后台触发 | upload、preview、html、svg、pdf | 文件落点、触发页面、受影响角色 | `file-uploads`、`xss-src-testing` |
| URL 拉取/Webhook → 内网/云元数据 → 凭据影响 | url、callback、webhook、metadata | 回连证据、响应差异、云资源影响 | `ssrf-testing`、`cloud-storage-security-testing` |
| 弱资产 → 登录态复用 → 主业务影响 | old admin、test、staging、cookie | 主体归属、登录态边界、可达主业务 | `weak-asset-takeover-testing` |

## 3. 业务链验证步骤

每条链路按以下顺序验证：

1. **范围与主体归属**：确认资产、接口、App、小程序、云资源属于项目收洞范围。
2. **业务流程基线**：正常账号、正常对象、正常角色下完整走一遍流程。
3. **弱信号定位**：标出参数、身份、对象、状态、租户或文件落点的可变点。
4. **最小变异请求**：只改一个关键变量，记录请求、响应和状态差异。
5. **最终业务状态**：用页面、查询接口、导出文件、后台记录或通知确认真实影响。
6. **影响边界**：只写已验证能力，不能把单个对象越权夸大成全站数据泄露。
7. **提交前门禁**：交给 `src-evidence-quality-gate` 检查对象归属、基线/变异、响应 diff 和最终状态。

## 4. 链路强度分级

```text
链路强度分 = 可控入口 20% + 权限/对象突破 25% + 最终业务状态 25% + 影响可解释 20% + 平台可收录 10%

>= 90：可作为主报告链路
75-89：可提交，但需补证据或补影响边界
60-74：作为辅助链路或降级提交
< 60：暂存，回到失败决策树
```

## 5. 证据模板

```markdown
1. 链路名称
   - 模式：
   - 入口：
   - 影响对象：

2. 基线流程
   - 账号 / 角色：
   - 正常请求：
   - 正常响应：
   - 正常最终状态：

3. 变异流程
   - 修改点：
   - 变异请求：
   - 响应差异：
   - 最终业务状态：

4. 影响说明
   - 已验证影响：
   - 未验证不写：
   - 可能评级：

5. 后续分流
   - 证据质量门禁：`src-evidence-quality-gate`
   - 报告收口：`src-evidence-pack-builder`
   - 平台适配：`src-platform-policy-adapter`
```

## 6. 常见误区

- 只有接口 `success`，没有页面、查询、导出或状态变化，不足以证明业务影响。
- 只看到对象 ID 递增，不等于越权成立，必须证明对象归属和访问边界。
- 只拿到后台路径，不等于后台漏洞，必须证明身份、权限或状态突破。
- 只证明前端隐藏菜单，不等于权限绕过，必须验证服务端鉴权。
- 只证明单账号行为，不足以覆盖租户/角色矩阵。

## 7. 分流规则

- 资产排序阶段发现 P0/P1 业务入口 → `src-asset-value-prioritizer` 后进入本 skill。
- 单点越权明显 → `account-role-matrix-testing` 与 `business-logic-idor-testing`。
- 资金、优惠、退款、积分 → `payment-coupon-logic-testing`。
- 链路证据已成型 → `src-evidence-pack-builder`。
- 链路证据缺对象归属、对照或最终状态 → `src-evidence-quality-gate`。

## 8. 证据原则

关键请求、响应、对象 ID、租户 ID、状态字段、导出结果和最终状态证明默认保留完整可审核版本。只有用户明确要求、平台规则要求，或出现无关第三方真实敏感数据且不影响复现时，才做最小化遮挡。
