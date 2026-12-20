# 小程序、JavaScript 与原生库

## 微信小程序

1. 解包后先找 `app.json`、页面路由、分包、请求封装和环境配置。
2. 定向搜索域名、接口、密钥、token、签名函数、`wx.request`、登录与文件操作。
3. 追踪接口参数从页面输入到请求封装的转换；区分公开标识、临时令牌和真正密钥。
4. 复现签名时保留字段顺序、编码、时间戳、随机数和请求体序列化方式。

## JavaScript 逆向

- 优先从 Network/XHR/fetch/WebSocket 的最终参数反向定位生成函数。
- 在浏览器运行时 hook `fetch`、XHR、WebSocket、JSON、常见加密入口和目标函数，记录输入输出与调用栈。
- 混淆代码先做常量折叠、控制流和反调试隔离；JSVM 先插桩调度器和关键 opcode，不要直接手工展开全部字节码。
- 环境补丁遵循“缺什么补什么”，避免一次伪造完整浏览器造成行为差异。

## JNI、so、Flutter、Unity

- APK 中先确认 ABI、`System.loadLibrary`、`RegisterNatives` 和 Java→native 映射。
- 用 `readelf/nm/objdump/rabin2` 建图，再用 Ghidra/IDA/Frida 定位参数和返回值；结构恢复、符号恢复和 Unicorn 仿真转 `ctf-reverse` 深挖。
- Flutter 关注 `libapp.so`、Dart snapshot、平台通道和网络层；Unity 关注 `global-metadata.dat`、`libil2cpp.so` 与方法映射。
