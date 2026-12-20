---
name: gcp-security-testing
description: This skill should be used when the user needs authorized Google Cloud security testing, IAM and service account review, workload identity federation assessment, organization policy audit, Cloud Storage exposure validation, GKE security review, Cloud Run/Functions risk analysis, or GCP privilege escalation path mapping.
metadata:
  risk: offensive
  source: ldsk-92-plus
  author: ldsk
  tags:
    - security
    - gcp
    - google-cloud
    - cloud-security
    - iam
---

# Google Cloud / GCP 安全测试

目标：在授权 GCP 组织、Folder、Project、服务账号、Workload Identity Federation、GKE、Cloud Storage、Cloud Run / Functions 场景中，识别身份权限、资源暴露、联邦身份边界和可验证影响。

## 0. 使用边界

- 仅用于授权 GCP 组织 / 项目 / 靶场 / 内部云审计。
- 先确认组织 ID、folder/project 范围、测试账号、允许 API、禁止变更动作和日志要求。
- 生产环境优先只读枚举和路径证明，不创建资源、不修改 IAM、不读取真实敏感数据，除非明确授权。
- service account key、access token、refresh token、对象内容必须脱敏。

## 1. 入口点

- 资源层级：Organization、Folder、Project、Billing、Shared VPC。
- IAM：primitive roles、predefined roles、自定义 role、IAM Conditions、deny policy、Principal Access Boundary。
- 服务账号：user-managed keys、serviceAccountUser、serviceAccountTokenCreator、workloadIdentityUser、owner/editor 绑定。
- 联邦身份：Workload Identity Federation pool/provider、attribute mapping、attribute condition、GitHub/GitLab/Azure/AWS OIDC。
- 资源：Cloud Storage、Secret Manager、Cloud Run、Cloud Functions、GKE、Artifact Registry、Cloud Build、Pub/Sub、BigQuery。

## 2. 最小流程

1. **范围确认**：记录 org/folder/project、授权账号、允许服务、禁止动作。
2. **当前身份识别**：确认 principal email、type、project 可见性、当前 token scope。
3. **IAM 基线**：枚举 project/folder/org 级绑定，重点看 Owner、Editor、IAM Admin、Service Account Admin、Token Creator。
4. **服务账号审计**：检查 key、owner、可 impersonate 关系、跨项目绑定、默认服务账号权限。
5. **联邦身份审计**：检查 issuer、audience、attribute mapping、attribute condition 是否绑定 repo/branch/environment。
6. **高价值资源审计**：Storage、Secret Manager、Cloud Run/Functions、GKE、Artifact Registry、Cloud Build。
7. **路径归因**：把风险归因到可读、可写、可 impersonate、可部署、可授权、可提权。
8. **证据收束**：只记录最小资源元数据、自有测试对象、权限差异和修复建议。

## 3. 重点测试矩阵

| 方向 | 检查点 | 风险判断 |
| --- | --- | --- |
| Primitive roles | Owner / Editor / Viewer 过宽 | Editor 可写资源，Owner 可授权 |
| Service account keys | user-managed key、长期 key、泄露 key | 持久化访问和离线滥用 |
| Impersonation | serviceAccountUser / TokenCreator / workloadIdentityUser | 可代入高权限服务账号 |
| WIF / OIDC | attribute condition 过宽、audience 未限制 | 外部 CI 身份可换 GCP token |
| Cloud Storage | allUsers/allAuthenticatedUsers、bucket IAM、ACL、signed URL | 公开读写、数据泄露、覆盖 |
| Secret Manager | secretAccessor 过宽、跨项目访问 | 凭据泄露和横向移动 |
| Cloud Run/Functions | unauthenticated invoker、env secrets、部署权限 | 未授权调用或代码执行路径 |
| GKE | workload identity、cluster-admin、metadata access、node SA | 容器到云权限横向 |
| Cloud Build | build trigger、SA 权限、artifact push | CI/CD 供应链投毒 |

## 4. 验证步骤 / PoC

- 当前身份：只读确认 principal、project、有效 scope。
- IAM：导出角色绑定，标注 inherited / direct / conditional。
- 服务账号：只验证能否 impersonate / generateAccessToken；非授权不使用高权限 token 执行写操作。
- Storage：只访问自有测试对象或公开无敏感对象；写入测试文件需明确授权并可清理。
- Secret Manager：只读取授权测试 secret 或证明有 `secretmanager.versions.access` 权限，不读取真实密钥。
- GKE：只做 kubeconfig/RBAC/workload identity 路径证明；不逃逸生产节点。

## 5. 影响评估

- 可见性：能枚举资源层级、IAM、服务账号、公开资源。
- 数据访问：能读 Storage、Secret Manager、BigQuery、日志、镜像。
- 运行能力：能部署 Cloud Run/Functions、触发 Cloud Build、写 Artifact Registry。
- 身份扩展：能 impersonate 服务账号、生成 token、创建 key。
- 权限提升：能修改 IAM、绑定高权限角色、接管 CI/CD 服务账号。

## 6. 防御建议 / 修复方案

- 禁止默认使用 Owner / Editor；拆分最小 predefined/custom role。
- 禁止或严格例外化 user-managed service account keys；优先 WIF / metadata identity。
- 收敛 `iam.serviceAccountTokenCreator`、`iam.serviceAccountUser`、`workloadIdentityUser`。
- WIF provider 使用严格 attribute condition：组织、仓库、分支、环境、workflow、audience 精确绑定。
- Cloud Storage 禁止公开访问，启用 uniform bucket-level access 和组织策略。
- Secret Manager 最小授权，按项目/环境隔离，启用访问日志和异常读取告警。
- Cloud Run/Functions 默认需要认证，部署 SA 最小权限，环境变量避免明文 secret。
- GKE 启用 Workload Identity、RBAC 最小化、禁用节点 metadata 过宽访问。
- Cloud Build / Artifact Registry 配置签名、来源验证、触发器分支保护和最小部署权限。
