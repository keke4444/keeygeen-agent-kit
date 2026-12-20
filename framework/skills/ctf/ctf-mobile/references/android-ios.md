# Android 与 iOS

## Android

```bash
apktool d APP.apk -o apktool_out
jadx -d jadx_out APP.apk
aapt dump badging APP.apk
unzip -l APP.apk | head
```

检查导出 Activity/Service/Receiver/Provider、Intent/Deep Link、WebView bridge、备份和调试配置、外部存储、数据库/SharedPreferences、网络安全配置、动态加载、DEX/so 和签名校验。

动态分析优先 hook：输入校验、加解密、编码、JNI 边界、HTTP 构造和返回值。DEX 被运行时加载或加密时，定位 ClassLoader 和内存映射再 dump；不要先盲目全内存扫描。

FlowDroid 用于 source→sink 候选追踪，需结合自定义 `SourcesAndSinks`、Android 平台包和回调模型；结果为空可能是反射、JNI 或动态加载，不等于无数据流。

## iOS

检查 Info.plist、URL Scheme/Universal Link、ATS、Keychain、NSUserDefaults、SQLite、剪贴板、WebView bridge、Mach-O 字符串/符号和 Framework。需要解密二进制时先确认包是否来自加密 App Store 安装，再选择运行时 dump。

Frida/LLDB 优先观察 Objective-C/Swift 方法参数、返回值、CommonCrypto/CryptoKit、网络请求和越狱/调试检测。签名和重打包变化可能触发完整性校验，应区分业务失败与反分析。
