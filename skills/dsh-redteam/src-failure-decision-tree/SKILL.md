---
name: src-failure-decision-tree
description: This skill should be used when bounty/SRC vulnerability validation gets stuck and the user needs a structured decision tree for negative results, false positives, permission-denied responses, missing account roles, unstable state changes, WAF/noise interference, incomplete evidence, and deciding whether to pivot, downgrade, chain, or stop.
metadata:
  risk: defensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - triage
    - decision-tree
    - validation
---

# SRC 失败路径决策树

用于验证过程中出现“看起来有洞但打不穿 / 证据不够 / 响应不稳定 / 缺角色”的情况。目标是减少无效重复测试，快速决定继续、换线、降级、串联或停止。

## 1. 失败类型判断

| 现象 | 优先判断 | 下一步 |
| --- | --- | --- |
| 403 / 无权限 | 身份、角色、租户是否匹配 | 建账号矩阵或换角色 |
| 200 但无数据 | 对象 ID 是否真实存在、是否归属清楚 | 用 B 账号确认对象 |
| success 但状态不变 | 是否异步、是否需要查询最终状态 | 查页面/接口/导出结果 |
| 只能读自己的数据 | 参数是否被后端覆盖 | 尝试对象参数、租户参数、批量参数 |
| 单点影响弱 | 是否能接导出、后台、云、文件、审批 | 进入业务链串联 |
| 触发风控/WAF | 请求是否过重或特征明显 | 最小化请求、降低频率、保留证据 |
| 缺少高权账号 | 是否可用注册、邀请、组织加入路径 | 转注册/租户/角色链 |

## 2. 决策流程

```text
发现线索
  → 能否稳定复现？
      否：暂存为 P2，记录触发条件
      是：继续
  → 能否证明对象/租户归属？
      否：补账号矩阵或对象截图
      是：继续
  → 是否产生最终业务状态？
      否：查异步结果、页面、导出、后台预览
      是：进入证据包
  → 影响是否够报告？
      否：尝试业务链串联或降级为信息泄露
      是：报告收口
```

## 3. 输出模板

```markdown
1. 当前失败点
- 接口 / 功能：
- 现象：
- 已确认事实：
- 未确认假设：

2. 决策树定位
- 失败类型：
- 最可能原因：
- 需要补的最小证据：

3. 下一步
- 继续验证：
- 换线 / 串联：
- 降级记录：
- 停止条件：

4. 结论
- 是否可报告：是 / 否 / 待补证
- 若不可报告，保留为哪个辅助线索：
```

## 4. 停止条件

满足任一条件即可停止当前分支：

- 无法证明目标对象不属于当前账号。
- 只有前端差异，没有后端响应或最终状态。
- 需要未授权账号或不可获得角色才能继续。
- 影响无法解释为业务风险，也无法与其他节点串联。
