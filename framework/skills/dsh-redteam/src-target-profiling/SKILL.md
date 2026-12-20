---
name: src-target-profiling
description: This skill should be used when the user gives an authorized bounty/SRC/EduSRC/crowdsourced target and needs automatic target profiling, scope-to-asset mapping, subject relationship analysis, account-system inference, high-value entry ranking, and first-round vulnerability-hunting queue generation before choosing specialized testing paths.
metadata:
  risk: offensive
  source: ldsk-src-capability
  author: ldsk
  tags:
    - security
    - src
    - bug-bounty
    - recon
    - target-profiling
---

# SRC 目标自动画像

用于赏金漏洞 / SRC / EduSRC / 众测项目开局。目标不是直接堆扫描项，而是把一个主体、根域名、App、小程序或项目规则转成可执行的漏洞挖掘画像。

## 1. 输入信息

优先收集：

- 项目名称、主体名、根域名、App / 小程序 / 公众号入口。
- 项目规则、收录范围、测试账号、提交通道。
- 已知业务线：登录、注册、教务、商城、支付、后台、开放平台、云资源。
- 已知资产：主站、管理端、API、静态资源域名、下载页、文档站。

## 2. 主体画像

输出主体关系表：

| 类型 | 内容 | 价值 | 后续动作 |
| --- | --- | --- | --- |
| 主体公司 / 学校 | 名称、备案、品牌 | 确认归属 | 进入资产扩展 |
| 子公司 / 学院 | 名称、域名、业务 | 扩大合法资产面 | 标记范围证据 |
| 历史系统 | 老域名、老后台、测试站 | 高概率弱资产 | 指纹和入口确认 |
| 第三方系统 | OA、支付、客服、工单 | 判断是否收录 | 先确认业务关系 |

## 3. 入口分类

把目标按攻击面归类：

- Web：主站、后台、管理端、运营端、商户端。
- API：REST、GraphQL、Swagger、OpenAPI、移动端接口。
- 身份：登录、注册、找回、换绑、扫码、OAuth / SSO。
- 业务：订单、优惠券、积分、审批、导入导出、报表。
- 文件：上传、预览、远程图片、PDF / Office 转换。
- 移动端：App、小程序、公众号菜单、端侧配置。
- 云：bucket、STS、AK/SK、签名 URL、Serverless。
- 后台与弱资产：测试环境、Druid、Actuator、老 CMS、OA。

## 4. 优先级排序

资产很多或入口很多时，先进入 `src-asset-value-prioritizer` 做业务价值排序，再进入 `auto-specialty-routing-score` 做专项分流；不要把所有资产平均测试。

优先级按可形成业务影响排序：

| 优先级 | 入口特征 | 首选专项 |
| --- | --- | --- |
| P0 | 登录、对象 ID、租户、导出、审批、后台 | 认证 / 越权 / 多角色矩阵 |
| P0 | 订单、支付、优惠券、余额、退款 | 支付业务逻辑 |
| P0 | source map、JS baseURL、Swagger、GraphQL | 前端 API / GraphQL |
| P1 | 上传、远程图片、Webhook、PDF 生成 | 上传 / SSRF / 高危链 |
| P1 | bucket、STS、AK/SK、云函数 | 云存储 / 云权限 |
| P1 | 小程序、App、签名、证书锁定 | 移动端 / JS 逆向 |
| P2 | 老后台、版本指纹、默认页 | 弱资产 / 指纹验证 |

## 5. 首轮输出模板

```markdown
1. 目标画像
   - 主体：
   - 入口：
   - 账号体系：
   - 高价值业务：

2. 资产与入口队列
   - P0：
   - P1：
   - P2：

3. 专项分流建议
   - 命中信号：
   - 推荐 skill：
   - 验证目标：

4. 证据计划
   - 范围证明：
   - 基线请求：
   - 对照账号：
   - 最终状态确认：
```

## 6. 分流规则

画像完成后，不停留在总控层；资产较多时先进入 `src-asset-value-prioritizer` 生成 P0/P1 队列，再按信号进入专项：

- `userId / orderId / tenantId / export` → `business-logic-idor-testing`、`account-role-matrix-testing`。
- `amount / coupon / refund / callback` → `payment-coupon-logic-testing`；多节点影响不清时进入 `src-business-chain-pattern-library`。
- `baseURL / source map / Swagger` → `api-frontend-asset-testing`、`vue-route-source-leak-testing`。
- `GraphQL / introspection / resolver` → `graphql-api-security-testing`。
- `upload / preview / remote image` → `file-uploads`、`ssrf-testing`、`high-risk-entry-chain-testing`。
- `bucket / STS / AK/SK` → `cloud-storage-security-testing`。
- `App / 小程序 / sign / encrypt` → `wechat-miniprogram-testing`、`android-app-traffic-frida`、`js-reverse-automation`。
