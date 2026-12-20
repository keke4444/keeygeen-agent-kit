---
name: graphql-api-security-testing
description: This skill should be used when the user needs authorized GraphQL API security testing, schema discovery, introspection review, resolver authorization testing, BOLA/IDOR validation, query depth and batching abuse analysis, GraphQL injection testing, or GraphQL-specific bug bounty evidence collection.
metadata:
  risk: offensive
  source: ldsk-92-plus
  author: ldsk
  tags:
    - security
    - graphql
    - api-security
    - bug-bounty
    - idor
---

# GraphQL API 安全测试

目标：在授权 GraphQL API、公开靶场、本地服务、SRC / 众测范围中，围绕 schema、resolver、字段级授权、批量查询、深度查询、注入和错误泄露构建最小可复现证据链。

## 0. 使用边界

- 仅用于授权 GraphQL API、公开靶场、CTF、本地测试环境。
- 生产环境避免高复杂度 DoS 查询；深度、alias、batch 测试必须低频、低复杂度、可控。
- 不批量枚举真实用户对象；IDOR / BOLA 使用自有账号和最小对象。
- token、用户数据、schema 中的敏感字段必须脱敏。

## 1. 入口点

- endpoint：`/graphql`、`/api/graphql`、`/v1/graphql`、Apollo / Hasura / Graphene / HotChocolate。
- introspection：`__schema`、`__type`、GraphiQL、Apollo Sandbox、Voyager。
- query / mutation / subscription：用户、组织、订单、文件、导出、管理、支付、webhook。
- transport：JSON body、GET query、batched requests、multipart upload、WebSocket subscription。
- auth：Authorization header、cookie、API key、tenant header、operationName、variables。

## 2. 最小流程

1. **基线请求**：记录正常 query/mutation、变量、角色、对象归属、响应字段。
2. **Schema 发现**：优先尝试合法文档 / introspection；关闭时从前端 JS、错误、历史流量恢复 operation。
3. **对象归属矩阵**：两个自有账号、不同角色 / 租户，对 userId / orgId / node id / global id 做横向替换。
4. **字段级授权**：同一 resolver 下检查敏感字段是否只在前端隐藏而后端返回。
5. **Mutation 状态确认**：写入、审批、删除、导出、支付类 mutation 必须回查最终状态。
6. **复杂度测试**：低风险验证 depth、alias、batch、fragment recursion、pagination limit。
7. **输入验证**：按 resolver 参数测试 SQL/NoSQL/LDAP/template/path/url/file 注入线索。
8. **证据收口**：记录 operation、variables、修改点、响应差异、最终业务影响。

## 3. 重点测试矩阵

| 类型 | 修改点 | 必须确认 |
| --- | --- | --- |
| BOLA / IDOR | `id`、global ID、Relay node、base64 ID | 是否读取/修改他人对象 |
| 租户越权 | `tenantId`、`orgId`、header、context var | 是否跨租户返回数据 |
| 字段级越权 | selection set 添加敏感字段 | 后端是否返回未授权字段 |
| Mutation 越权 | role/status/owner/approval/payment 变量 | 最终业务状态是否变化 |
| 批量滥用 | JSON array batch、alias 多路查询 | 是否绕过速率限制或批量导出 |
| 深度/复杂度 | nested relation、fragment、pagination limit | 是否造成异常延迟/资源消耗 |
| 注入 | filter/search/orderBy/where/input object | 是否进入后端查询或 sink |
| 文件上传 | multipart spec、upload mutation | MIME/扩展名/对象权限/执行链 |

## 4. 验证步骤 / PoC

- 使用自有账号 A/B：先分别查询自己的对象，记录 ID 和字段。
- 在 A 的 query variables 中替换 B 的对象 ID；不要遍历真实 ID 空间。
- 对 selection set 增加敏感字段，如 email、phone、role、permissions、internalNote、token 状态字段。
- 对 mutation 先使用无害字段或测试对象；破坏性 mutation 只证明存在性，不执行真实删除/退款/群发。
- 对复杂度测试使用很小的 depth/alias/batch 梯度，并记录响应时间/错误，不做压测。
- 对 introspection 关闭场景，记录错误信息、前端 operation、persisted query hash、文档泄露来源。

## 5. 影响评估

- 只读越权：可读取他人对象、跨租户数据、敏感字段。
- 可写越权：可修改对象、状态、权限、审批、文件、订单。
- 批量影响：batch/alias/pagination 可扩大导出或枚举范围。
- 可用性影响：复杂度控制缺失导致低成本资源消耗。
- 输入影响：resolver 参数进入 SQL/NoSQL/模板/文件/URL sink。

## 6. 防御建议 / 修复方案

- Resolver 层做对象归属和租户边界校验，不依赖前端 selection set。
- 字段级授权：敏感字段在 resolver / schema directive / policy 层控制。
- Mutation 做服务端状态机校验和最终对象归属校验。
- 禁用生产 introspection 或限制到授权角色；但不要把关闭 introspection 当作唯一防线。
- 启用 query depth、complexity、cost、timeout、body size、batch size、rate limit。
- 对 global ID / Relay node 解码后仍做对象权限校验。
- 对 filter/orderBy/where/input object 使用 allowlist 和参数化查询。
- 记录 GraphQL operationName、user、tenant、complexity、resolver error，并对异常 batch/depth 告警。
