---
name: cloud-storage-security-testing
description: "This skill should be used when testing cloud object storage security such as OSS, COS, S3, ACL/Policy exposure, STS/RAM permissions, presigned URLs, upload chains, bucket enumeration, and evidence-safe cloud storage findings."
---

# 云存储、临时凭证与上传链路测试

把这个 skill 当成“先把桶归属和权限边界拆明白，再用最小对象级证据证明风险”的作战手册来用。目标不是把整桶拉光，而是精确说明 read、list、write、overwrite、delete、STS、预签名 URL 各自能做到什么。

## 适用场景

- 目标使用 OSS / COS / S3 一类对象存储，前端、App、导出、头像、附件、CDN、上传接口里出现桶名或对象 URL。
- 你怀疑存在公共读、列桶、任意上传、覆盖写、AK/SK 泄露、STS 权限过宽、预签名 URL 可滥用。

## 前置条件

- 先确定云厂商、区域、bucket 名、对象 URL 模式、CDN 绑定、上传接口、签名参数格式。
- 先做归属证据：域名、CDN、对象路径、上传接口、前端配置、证书、业务内容都能用来证明这个桶属于当前目标。
- 只准备可控对象、可逆操作和低风险测试前缀，不拿真实业务文件做破坏性验证。

## 核心原则

- 先把桶与目标绑定起来，再谈漏洞。
- 把权限拆细：桶存在、对象读、桶列目录、对象写、覆盖写、删除、策略修改、临时凭证范围，每个影响都不同。
- ACL、Bucket Policy、阻止公共访问、STS/RAM 是不同层，不要混着看。
- 上传风险不只是“能上传”，还包括能否公开访问、能否覆盖、能否预览执行、能否被下游系统信任。
- AccessDenied 不代表所有方法都失败，但也不能因此无边界乱测；每个 method 分开验证。

## 操作流程

1. 确认厂商与基础概念：bucket、ACL、Policy、RAM 用户、RAM 角色、STS、预签名 URL、对象路径格式。
2. 按从轻到重的顺序测试：桶是否存在、已知对象是否可读、是否可 list、能否上传到自有前缀、能否覆盖、能否删除。
3. 如果拿到 STS / RAM / 临时 AKSK，解析策略，看 `action`、`resource`、`prefix`、过期时间，再验证最小能力。
4. 测试上传链路：扩展名、MIME、数据包格式、访问 URL、CDN 缓存、覆盖写、预览渲染、是否触发下游消费。
5. 测试预签名 URL：路径绑定、method 绑定、过期控制、可重放性、是否能被换对象或换方法。
6. 如果对象路径可预测，再结合用户目录、导出目录、头像目录做对象边界验证，而不是直接全桶遍历。
7. AK/SK 泄露或高权限 STS 场景下，坚持最小化验证，不直接扩大到控制台级破坏动作。

## 重点测试面

- 桶存在性、公共读、列桶、对象读。
- PUT 任意上传、覆盖写、删除、文件上传 XSS、下游预览执行。
- AK/SK 泄露、临时 STS 过宽、RAM 角色范围过大。
- 预签名 URL 的路径绑定、method 绑定、时效和重放。
- SSRF 打元数据后拿到临时凭证的组合链。

## 判断点与失败分支

- 如果 list 不行但已知对象可读，影响依然成立，只是侧重点变成对象暴露。
- 如果写入成功但无法公开读取，也可能仍有污染、覆盖、成本消耗或下游解析风险。
- 如果只有临时凭证，不要一上来遍历全桶，先证明权限边界。
- 如果预签名 URL 只对固定对象有效，继续测试 method、路径和过期绑定，不要直接判高危。
- 如果命中策略类高危（ACL/Policy 覆盖、完全控制），证据做到最小化即可，不做破坏性利用。

## 联动入口

- 当需要从前端或 App 提取桶名、临时凭证或上传链时，转到 `api-frontend-asset-testing` 或 `android-app-traffic-frida` 以补齐云资源入口线索。
- 当需要处理上传参数签名、加解密或响应明文化时，转到 `js-reverse-automation` 以恢复上传链可测性。
- 当怀疑可通过 SSRF 打元数据拿临时凭证时，转到 `ssrf-testing` 以先坐实服务端拉取与 metadata 访问能力。

## 期望产出

- 一张权限矩阵：read、list、write、overwrite、delete、policy、STS、signed URL。
- 一份桶归属与业务关联说明。
- 一组最小对象级证据和最终影响描述。
- 一段明确说明问题发生在公共权限、上传链、临时凭证还是预签名 URL 的归因记录。

## 常见坑

- 不要把桶存在回显直接当数据泄露。
- 不要上传会造成执行或破坏的内容。
- 不要为了证明 list 去拉整桶数据。
- 不要把 ACL、Policy、STS 混成一个权限层来判断。
