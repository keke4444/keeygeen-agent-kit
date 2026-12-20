---
name: account-role-matrix-testing
description: This skill should be used when the user needs bounty/SRC authorization testing across multiple self-controlled accounts, roles, tenants, organizations, devices, and platforms, including horizontal IDOR, vertical privilege escalation, tenant isolation, session lifecycle, export permissions, approval flows, and final-state verification matrices.
metadata:
  risk: offensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - authorization
    - idor
    - bola
    - multi-tenant
---

# 账号体系与多角色矩阵测试

用于 SRC 中最常见的越权、租户隔离、角色权限、会话生命周期验证。核心思想：不要只改一个 ID，要把账号、角色、租户、平台端、最终状态放到矩阵里验证。

## 1. 账号准备

最小账号组：

| 账号 | 角色 | 租户/组织 | 平台端 | 用途 |
| --- | --- | --- | --- | --- |
| A | 普通用户 | T1 | Web | 攻击方账号 |
| B | 普通用户 | T1 | Web | 同租户横向对照 |
| C | 普通用户 | T2 | Web | 跨租户对照 |
| D | 商户/企业/教师/审核员 | T1/T2 | Web/App | 纵向权限对照 |
| E | 管理员/运营账号 | 测试提供 | 后台 | 后台权限边界对照 |

没有完整角色时，先用可获得的自有账号建立最小矩阵。

## 2. 接口矩阵

对每个高价值接口建立矩阵：

| 接口 | 对象归属 | A 访问 A | A 访问 B | A 访问 C | 普通访问管理接口 | 最终状态 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GET /api/order/{id} | orderId | 成功 | 待测 | 待测 | 不适用 | 页面确认 |  |
| POST /api/address/update | addressId | 成功 | 待测 | 待测 | 不适用 | B 账号查询 |  |
| GET /api/export?ids= | ids | 成功 | 待测 | 待测 | 待测 | 文件内容确认 |  |

## 3. 验证类型

### 横向越权

- A 读取 / 修改 B 的对象。
- 对象字段：`userId`、`orderId`、`addressId`、`fileId`、`invoiceId`。
- 必须确认最终数据归属，不只看响应成功。

### 租户越权

- T1 用户访问 T2 的对象。
- 字段：`tenantId`、`orgId`、`companyId`、`schoolId`、`deptId`。
- 优先级高于普通 userId 越权。

### 纵向越权

- 普通用户访问管理接口。
- 低权限角色执行审核、导出、配置、成员管理。
- 修改 `role`、`permission`、`isAdmin`、`status` 不能只看前端效果，要确认后端状态。

### 会话生命周期

- 改密后旧 token 是否可用。
- 换绑后旧手机 / 旧邮箱 / 旧 OAuth 是否仍可登录。
- 禁用账号后旧 session 是否仍能访问敏感接口。
- Web / App / 小程序是否共用后端但退出策略不同。

## 4. 输出模板

```markdown
1. 账号与角色矩阵
| 账号 | 角色 | 租户 | 平台端 | 说明 |
| --- | --- | --- | --- | --- |

2. 接口权限矩阵
| 接口 | 对象 | A->A | A->B | A->跨租户 | 低权->高权 | 最终状态 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |

3. 成立问题
- 类型：横向 / 纵向 / 租户 / 会话
- 请求：
- 修改点：
- 响应差异：
- 最终状态：

4. 报告收口
- 影响对象：
- 可读/可写/可导出/可审批：
- 修复建议：服务端对象归属校验、角色校验、租户边界校验、session 失效。
```
