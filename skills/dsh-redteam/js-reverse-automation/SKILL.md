---
name: js-reverse-automation
description: "This skill should be used when reverse engineering frontend JavaScript security logic, including request signatures, encryption/decryption, breakpoint debugging, JSRPC, anti-debugging, and Burp/mitmproxy automation for authorized testing."
---

# JS 逆向与自动化加解密

把这个 skill 当成“先把请求看懂，再把自动化接进去”的作战手册来用。目标不是研究算法名字，而是尽快拿到可复用的明文改包能力。

## 适用场景

- 请求里出现 `sign`、`token`、`nonce`、`timestamp`、`encryptData` 一类字段。
- 只有前端能正常发包，Burp 改包后就立刻失效。
- 响应被加密，关键对象 ID、业务状态、签名材料看不清。
- 需要把补签、加密、解密能力接进 Burp、mitmproxy、CloudX、JSRPC。

## 前置条件

- 先抓到一套正常请求和对应响应，最好是登录后真实业务动作。
- 抓包链稳定，确认原始 header、body、cookie 顺序没有被代理破坏。
- 手里有 fresh token、cookie、deviceId 和可用时间窗口，不拿过期包硬调。
- 能在浏览器 DevTools 或运行时里打断点、看调用栈、看控制台作用域里的真实值。

## 核心原则

- 先找转换点，不要先猜算法。请求构造点、拦截器、sign 函数、响应 parser 比“这是 AES 还是 RSA”更重要。
- 动态调试优先于静态猜测，先让断点落在请求发出前和响应落地后。
- 请求链和响应链都要看，只做一半通常会卡在对象 ID、状态映射、签名材料回填上。
- 先求最小可用，不求全量复刻。能做到改一个关键字段后仍能过签，就足够推进漏洞测试。
- 依赖要列全：cookie、token、deviceId、nonce、timestamp、body 序列化顺序、header 顺序、公私钥、运行时状态。

## 专项模块：识别线索

- 看到固定 16 字节块、IV、padding 痕迹，优先怀疑 AES、SM4 一类对称加密。
- 看到只加密一小段随机材料或会话密钥，优先怀疑 RSA、SM2，不要误以为整包都走非对称。
- 看到不可逆摘要、拼接签名串、`body + timestamp + salt` 这类结构，优先考虑 MD5、HMAC、SHA、SM3 一类签名链。
- 看到 ECB/CBC 差异时，先确认有没有 IV、IV 从哪来、padding 是什么。
- 看到“加盐”，先问盐是固定常量、会话态、时间戳，还是服务端下发材料。

## 操作流程

1. 抓正常包，标记哪些字段在明文前后发生变化：sign、timestamp、nonce、payload、response data。
2. 在 JS 里搜 `encrypt`、`decrypt`、`sign`、`CryptoJS`、`interceptor`、`timestamp`、`nonce`、`axios`、`fetch`。
3. 在请求发出前下断点，记录函数输入、调用链、局部变量，以及控制台作用域里的真实值。
4. 在响应落地后再下断点，确认响应有没有二次解密、解压、反序列化。
5. 画出转换图：原始明文 -> 处理顺序 -> 最终发送；响应密文 -> 解密函数 -> 前端业务对象。
6. 先按最小依赖重放函数，严格保持 body/header 顺序、编码方式、IV、nonce、timestamp 处理一致。
7. 再决定自动化接法：直接抽函数、Node 跑、浏览器运行时、JSRPC、CloudX、mitmproxy、Burp 扩展。
8. 用新鲜请求反复验证，不要拿一包一次性成功就收工。

## 专项决策：自动化落地

- 依赖少、函数纯：直接抽函数或 Node 跑。
- 强依赖 DOM、window、运行时对象：优先 JSRPC 或浏览器注入式调用。
- 只需要在代理里改明文后自动补签：优先 Burp、mitmproxy、CloudX 联动。
- 只需要把响应看明白继续测洞：先做解密自动化，再考虑完整补签。
- App 或小程序共后端，但 Web 更容易调试：先在 Web 端复刻逻辑，再映射到移动端。
- 快速分流时可直接问自己三件事：`值在哪一层生成`、`能否离线复刻`、`是否必须保留运行时上下文`，答案会决定你走 Node、JSRPC 还是代理联动。

## 判断点与失败分支

- 如果断点总落不到关键位置，先从 XHR/fetch 断点、响应 parser、axios interceptor 反推。
- 如果函数强依赖浏览器作用域，不要急着全搬本地，先保留在运行时里调。
- 如果每次都只差一点点，多半是 body 顺序、大小写、编码、空格、header、时间戳没保持一致。
- 如果只盯请求不盯响应，容易漏掉真正的对象 ID、状态码映射和签名材料回填。
- 如果看到国密或套娃加密，先分层：外层摘要、密钥交换、内层对称加密，不要混成一层写死。
- 如果把一次请求的 nonce、timestamp 硬编码进脚本，说明自动化还没成。
- 最小自检时优先核对三件事：`原始序列化顺序`、`时间戳/nonce 是否新鲜`、`响应链是否也被还原`，这三项没过就不要急着怀疑算法本身。

## 联动入口

- 当需要先稳定抓包与重放链时，转到 `burp-yakit-proxy-workflow` 以完成代理链与原始包整理。
- 当需要从前端包、路由或静态资源定位真实接口时，转到 `api-frontend-asset-testing` 以补足接口入口。
- 当需要从源码、route、`.map` 或前端权限逻辑反推接口时，转到 `vue-route-source-leak-testing` 以补足前端结构线索。
- 当目标在 App 或小程序且运行时障碍较多时，转到 `android-app-traffic-frida` 或 `wechat-miniprogram-testing` 以获取更稳定的端侧上下文。

## 期望产出

- 一张明文到密文、密文到业务对象的转换图。
- 一份依赖清单：token、cookie、deviceId、IV、nonce、timestamp、key 来源。
- 一条可复用的自动化链：改明文 -> 自动补签/加密 -> 自动解密响应。
- 一份新鲜请求验证记录，证明不是一次性成功。

## 常见坑

- 不要把算法名当答案，先找真实调用链。
- 不要只会请求补签，不会响应解密。
- 不要忽略控制台作用域里的临时变量和运行时状态。
- 不要为了“全量还原”浪费时间，先拿到能推进测试的最小能力。
