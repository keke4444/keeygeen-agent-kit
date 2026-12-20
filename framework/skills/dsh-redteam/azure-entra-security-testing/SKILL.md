---
name: azure-entra-security-testing
description: This skill should be used when the user needs authorized Azure and Microsoft Entra ID security testing, tenant review, conditional access assessment, workload identity federation review, app registration abuse analysis, managed identity risk review, Azure RBAC/IAM privilege escalation path mapping, or cloud audit evidence collection.
metadata:
  risk: offensive
  source: ldsk-92-plus
  author: ldsk
  tags:
    - security
    - azure
    - entra-id
    - cloud-security
    - identity-security
    - iam
---

# Azure / Microsoft Entra ID 安全测试

目标：在授权 Azure 租户、Microsoft Entra ID、订阅、资源组、应用注册、服务主体、托管身份、CI/CD 联邦身份场景中，识别身份边界、权限路径、配置缺陷和可验证影响，并输出可修复的最小证据链。

## 0. 使用边界

- 仅用于授权 Azure / Entra 租户、内部云环境、CTF / 靶场或代码级云配置审计。
- 先确认租户 ID、订阅 ID、测试账号角色、允许枚举范围、禁止变更项和日志要求。
- 生产环境优先只读枚举和路径证明；创建资源、修改策略、授予权限、禁用安全控制前必须有明确授权。
- 凭据、token、证书、密钥、用户数据必须脱敏记录。

## 1. 入口点

- Entra ID：用户、组、角色、管理单元、条件访问、MFA、PIM、应用注册、企业应用、服务主体。
- Azure IAM：订阅、管理组、资源组、角色分配、自定义角色、托管身份、Key Vault、Storage、Function、VM、AKS。
- 工作负载身份：GitHub Actions OIDC、Azure DevOps service connection、federated identity credential、service principal secret / cert。
- 公开暴露：Storage blob、App Service、Function endpoint、AKS ingress、Key Vault firewall、Container Registry。

## 2. 最小流程

1. **范围确认**：记录租户、订阅、资源组、测试账号、允许动作、禁止动作、日志留存要求。
2. **当前身份识别**：确认 user / service principal / managed identity、对象 ID、租户 ID、订阅可见性、token scope。
3. **目录权限审计**：检查全局管理员、特权角色管理员、应用管理员、Cloud App Admin、Privileged Role Admin、PIM eligible/active 状态。
4. **应用注册与服务主体**：检查 client secret / cert、redirect URI、API permissions、admin consent、owner、federated credentials。
5. **条件访问与 MFA**：检查覆盖范围、排除账号、legacy auth、设备合规、地点条件、break-glass 账号策略。
6. **Azure RBAC 路径**：枚举 Owner、User Access Administrator、Contributor、自定义角色、role assignment write、managed identity assignment。
7. **高价值资源**：审计 Key Vault、Storage、Function、VM extension、Automation Account、ACR、AKS、Log Analytics。
8. **最小影响证明**：优先证明“可读 / 可列 / 可写 / 可授权 / 可执行 / 可提权”的权限边界，不做破坏性横向。

## 3. 重点测试矩阵

| 方向 | 检查点 | 风险判断 |
| --- | --- | --- |
| 条件访问 | 排除用户、未覆盖应用、legacy auth、仅报告模式 | 可绕过 MFA 或地点/设备限制 |
| 应用注册 | 弱 redirect URI、过宽 API 权限、长期 secret、owner 过多 | OAuth 接管、Graph 数据访问、持久化 |
| 服务主体 | client secret 泄露、证书长期有效、权限过大 | 自动化身份可横向访问资源 |
| 联邦身份 | subject 过宽、repo/branch/tag 未绑定、环境未保护 | CI OIDC token 可换取云权限 |
| Azure RBAC | Owner/User Access Admin、roleAssignments/write、自定义通配 | 可授权、提权、持久化 |
| 托管身份 | VM/Function/AKS 可请求 metadata token | 资源身份被滥用访问 Key Vault/Storage |
| Key Vault | public network、access policy/RBAC 过宽、secret list/get | 凭据泄露与二次横向 |
| Storage | public blob、shared key、SAS 过宽、container list | 数据泄露、写入、覆盖 |

## 4. 验证步骤 / PoC

- 对身份权限只做最小只读验证：枚举当前主体、可见订阅、角色分配、可访问资源。
- 对敏感资源只读取自有测试 secret/blob 或元数据；不得读取真实用户敏感内容作为证明。
- 对 OIDC / federated identity 只证明 subject / audience / issuer 绑定是否过宽；如需换 token，使用授权测试 repo / branch。
- 对提权路径优先输出路径图和必要权限条件；非授权不得实际授予角色或修改目录角色。

## 5. 影响评估

按能力分级：

1. 可枚举：目录、订阅、资源、角色关系可见。
2. 可读：Key Vault secret、Storage object、日志、配置、代码包可读。
3. 可写：Storage 写入、Function 配置修改、App setting 修改、VM extension 写入。
4. 可授权：能新增 role assignment、owner、app owner、API consent。
5. 可执行：可触发 Function、RunCommand、Automation、CI/CD deploy。
6. 可提权 / 持久化：能获得更高目录或订阅权限、植入长期凭据。

## 6. 防御建议 / 修复方案

- Entra 角色最小权限；启用 PIM、审批、时间限制、审计告警。
- 条件访问覆盖所有用户和关键应用；break-glass 账号单独监控。
- 应用注册限制 owner，清理长期 secret，改用短期证书或托管身份。
- OIDC federated credential 精确绑定 org/repo/branch/environment/audience。
- Azure RBAC 清理 Owner / User Access Administrator，避免通配自定义角色。
- Key Vault 启用最小权限、私有网络、软删除、purge protection、访问日志。
- Storage 禁止匿名访问，收敛 SAS，有效期最短化，关闭 shared key（如业务允许）。
- 为 role assignment、Key Vault secret read、federated credential 变更配置告警。
