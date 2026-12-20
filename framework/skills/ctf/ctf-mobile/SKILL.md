---
name: ctf-mobile
description: CTF 移动端和小程序安全技能。适用于 Android APK/AAB/DEX/JNI/Flutter/Unity、iOS IPA/Mach-O、微信小程序、移动接口、证书锁定、Frida 动态分析、FlowDroid 数据流和客户端签名算法还原。纯原生算法逆向可转 ctf-reverse。
---

# CTF 移动端与小程序

## 分流

- Android/iOS 应用结构、组件、存储、网络与动态验证：读 [android-ios.md](references/android-ios.md)。
- 微信小程序、JavaScript 签名、JNI/so、Flutter/Unity 和运行时追踪：读 [js-miniapp-native.md](references/js-miniapp-native.md)。
- 后端接口越权或业务逻辑成为主线时转 `ctf-web` 或 `ctf-pentest`。
- 原生库算法、壳、VM 和反调试成为主线时转 `ctf-reverse`。

## 工作流

1. 识别包类型、架构、框架、签名、入口组件、原生库和资源。
2. 静态提取清单、路由、字符串、接口、证书、公钥、配置、密钥和 WebView/深链。
3. 画出 `用户输入/本地数据 → Java/Swift/JS → JNI/原生/网络 → 校验结果` 的最短路径。
4. 优先 hook 参数、返回值和加解密边界；只有静态受阻时再做全局反混淆或脱壳。
5. 把客户端逻辑复现成最小 Python/JavaScript 请求并验证服务端，再追 flag。

## 原则

- 静态硬编码的测试 flag、示例地址和资源字符串必须通过调用路径或平台提交验证。
- 绕过证书锁定只解决可见流量，不自动等于漏洞。
- FlowDroid 等数据流结果只作为候选，需确认生命周期、组件导出和实际可达性。
- 模拟器、真机和解题容器是不同环境，记录架构、系统版本、包版本和 hook 位置。
