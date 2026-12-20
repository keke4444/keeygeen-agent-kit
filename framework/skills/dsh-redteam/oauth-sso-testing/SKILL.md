---
name: oauth-sso-testing
description: "This skill should be used when the user needs authorized security work for oauth sso testing: 面向 OAuth2、SSO 登录、redirect_uri、state、code、token、扫码绑定与本地 session 处理的中文实战 skill。"
---

# OAuth、SSO 与登录绑定链测试

把这个 skill 当成“先把整条授权与本地登录链看全，再盯绑定、跳转、token 与 session 消费逻辑”的作战手册来用。目标不是只找到一个可控 redirect，而是确认它能不能真的劫持登录态、错误绑定账号或放大成账号接管。

## 适用场景

- 目标存在 OAuth2 第三方登录、统一登录 SSO、扫码登录、OneClick 一类链路。
- 你怀疑存在 `redirect_uri`、`state`、`nonce`、PKCE、`code`、`token`、本地 session、扫码绑定处理不严。
- 目标里已经有开放重定向、XSS、低危跳转点，想尝试串成更强影响。

## 前置条件

- 完整抓一套正常登录流程，标出 `client_id`、`redirect_uri`、`state`、`nonce`、`code`、`token`、本地 cookie、登录后跳转参数。
- 准备两个自有账号，分别做跨账号、跨 session、跨绑定测试。
- 先分清问题发生在 IdP、业务系统 callback，还是本地 session 建立阶段。

## 核心原则

- 把整条链看全：发起授权、IdP 登录、code 返回、callback、本地 session 建立、登录后跳转，每一步都可能出问题。
- 绑定关系是关键：`code` 与 `client_id`、`redirect_uri`、`state`、`nonce`、PKCE、用户、session、过期时间是否真的绑定。
- 很多低危点能和 SSO 串起来，比如开放重定向、callback 处理不严、登录后跳转不严、XSS、session 固定。
- 账户绑定问题不只看第三方 token，还要看 email、phone、openid/unionid 和本地已有账号的消费逻辑。
- `#` 片段、前端存储的 `access_token`、扫码无确认绑定这类场景，往往是本地消费逻辑的问题，不一定在 IdP 本身。

## 操作流程

1. 抓正常授权链，记录所有安全字段、跳转参数和本地 session 建立点。
2. 测试 `redirect_uri`：路径、子域、大小写、编码、二次编码、跳转串联、callback 参数污染。
3. 测试 `state` / `nonce` / PKCE：删除、复用、跨 session 交换、过期重放、错绑定。
4. 测试 `code` 与 `token` 的归属：能否跨 `redirect_uri`、跨账号、跨 session、跨 client 使用。
5. 测试本地登录态消费：`access_token` 是否会被本地脚本、片段 `#`、前端跳转或存储逻辑错误消费。
6. 测试已有登录态下的绑定链：OAuth 第三方绑定、扫码绑定、无确认扫码登录、OneClick 一类账号接管路径。
7. 把低危点尝试串起来：开放重定向、XSS、跳转绕过、登录 CSRF、callback 污染、错误绑定。

## 重点测试面

- `redirect_uri` 与跳转域名绕过。
- `state`、`nonce`、PKCE 缺失、复用、跨 session 混用。
- `code`、`token`、`access_token` 在前端、本地存储、片段 `#`、跳转链里的错误消费。
- 扫码登录、扫码绑定、无确认登录、已有登录态下错误绑定。
- OneClick / 快速登录 / 单击登录这类弱确认链路。

## 判断点与失败分支

- 如果 `redirect_uri` 可控但拿不到 `code` / `token`，继续看 callback CSRF、登录后跳转劫持或本地登录态污染。
- 如果 `state` 缺失但无法跨账号利用，就把重点转到登录 CSRF、绑定错乱或本地 session 固定。
- 如果 IdP 是成熟第三方，更多时候问题在业务系统自己如何消费返回值。
- 如果 `#` 片段里的参数正常不出网，要继续看前端脚本是否把片段内容转存、拼接或再次带出。
- 如果低危点很多，优先尝试与 `code` / `token` / 绑定链路组合成真正影响，不要孤立地报弱跳转。

## 联动入口

- 当需要先拆登录、找回密码、扫码或会话清理链时，转到 `auth-login-testing` 以补齐身份与会话前提。
- 当小程序、公众号或移动端扫码链更容易复现时，转到 `wechat-miniprogram-testing` 或 `android-app-traffic-frida` 以补齐端侧链路。
- 当需要把开放重定向、XSS 或前端路由线索串进登录链时，转到 `xss-src-testing` 或 `vue-route-source-leak-testing` 以验证是否能放大成账号影响。

## 期望产出

- 一张 SSO 流程图，写清每个安全字段的绑定关系。
- 一组用自有账号即可复现的 `redirect`、`state`、`code`、`token`、绑定或 session 证据。
- 一段明确归因：问题在 IdP、业务系统 callback，还是本地 session / 前端消费逻辑。
- 一条说明问题如何由低危点串成更强影响的利用链。

## 常见坑

- 不要把所有开放重定向都强行说成 OAuth 高危。
- 不要只看 callback，不看本地 session 建立和 token 消费阶段。
- 不要拿无关真实账号去做绑定验证。
- 不要忽略扫码登录、无确认绑定、片段 `#` 参数这些前端消费细节。
