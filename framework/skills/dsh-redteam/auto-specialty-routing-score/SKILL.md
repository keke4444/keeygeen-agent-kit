---
name: auto-specialty-routing-score
description: This skill should be used when LDSK needs to automatically score bounty/SRC target signals and choose specialized skills based on observed parameters, business functions, asset types, identity flows, cloud clues, API patterns, and evidence value instead of relying on the user to name a vulnerability class.
metadata:
  risk: defensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - routing
    - bug-bounty
    - triage
---

# 自动专项分流评分器

用于用户没有明确说“测什么漏洞”时，把目标线索转换为专项 skill 队列。它服务于 `ldsk-src` 总控：目标资产很多时先由 `src-asset-value-prioritizer` 排资产队列，再识别信号并按权重进入专项。

## 1. 评分原则

每个入口按四类分数评估：

| 维度 | 说明 |
| --- | --- |
| Signal | 是否命中明确漏洞线索，如 `tenantId`、`amount`、`callback`、`sourceMappingURL` |
| Impact | 是否可能影响账号、隐私、资金、后台、云权限、批量数据 |
| Reproducibility | 是否容易用自有账号和最小请求复现 |
| Reportability | 是否容易形成 SRC 可提交证据链 |

推荐分数：

```text
总分 = Signal * 0.35 + Impact * 0.35 + Reproducibility * 0.15 + Reportability * 0.15
```

分流优先级：

```text
>= 85: P0 立即进入专项
70-84: P1 第二轮验证
50-69: P2 作为辅助线索
< 50: 暂存，不占用主线
```

## 2. 信号到专项映射

| 信号 | 推荐专项 | 默认优先级 |
| --- | --- | --- |
| `userId`、`uid`、`memberId`、`tenantId`、`orgId` | `business-logic-idor-testing`、`account-role-matrix-testing` | P0 |
| `ids`、`export`、`pageSize`、`download` | 批量导出越权 / 过度返回；可进入 `src-business-chain-pattern-library` 串联前端/API/越权/导出链 | P0 |
| `role`、`permission`、`admin`、`isAdmin` | 纵向越权 / 角色矩阵 | P0 |
| `orderId`、`amount`、`price`、`coupon`、`refund` | `payment-coupon-logic-testing`；多节点状态影响进入 `src-business-chain-pattern-library` | P0 |
| `callback`、`notify_url`、`redirect_uri` | 支付回调 / OAuth / SSRF | P0/P1 |
| `baseURL`、`apiPrefix`、`swagger`、`sourceMappingURL` | `api-frontend-asset-testing` | P0 |
| `graphql`、`introspection`、`query`、`mutation` | `graphql-api-security-testing` | P0 |
| `upload`、`fileId`、`preview`、`import` | 文件上传 / 文件越权 / 高危链 | P1 |
| `url`、`imageUrl`、`webhook`、`pdf`、`fetch` | `ssrf-testing` | P1 |
| `bucket`、`oss`、`cos`、`s3`、`sts`、`ak`、`sk` | `cloud-storage-security-testing` | P0/P1 |
| `appid`、`sign`、`encrypt`、`nonce`、`timestamp` | 小程序 / App / JS 逆向 | P1 |

## 3. 输出格式

```markdown
1. 命中信号
| 入口 | 命中字段/功能 | 分数 | 推荐专项 | 原因 |
| --- | --- | --- | --- | --- |

2. P0 专项队列
- skill：
  - 触发信号：
  - 验证目标：
  - 需要账号/请求：
  - 证据要求：

3. P1 / P2 暂存线索
- 

4. 下一步执行顺序
1. 
2. 
3. 
```

## 4. 分流示例

输入线索：

```text
Vue 前端，JS 里有 /api/order/detail?orderId=，/api/export?ids=，还有 source map。
```

输出：

```markdown
P0:
- api-frontend-asset-testing：source map + API 前缀，先提取完整接口。
- src-business-chain-pattern-library：source map → API → orderId / ids / export 命中前端到越权导出链。
- business-logic-idor-testing：orderId / ids / export 命中对象越权和批量导出。
- account-role-matrix-testing：需要两个账号确认横向、纵向、租户边界。

P1:
- cnvd-src-reporting：若导出他人数据成立，收口报告。
```
