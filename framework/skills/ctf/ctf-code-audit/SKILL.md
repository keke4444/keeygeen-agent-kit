---
name: ctf-code-audit
description: CTF 多语言源码审计技能。适用于给出完整或部分源码、依赖和配置，需要从入口到敏感操作追踪数据流并构造可验证利用链的题目；覆盖 Java、PHP、Python、Go、JavaScript/TypeScript、.NET、C/C++、Rust、Ruby 及常见框架、依赖和供应链问题。
---

# CTF 源码审计

目标是从源码中找一条可达、可控、可验证的拿 flag 路线，不是逐文件写审计报告。

## 核心流程

1. 读启动入口、路由、依赖锁文件、容器/部署配置、鉴权中间件和 flag 放置方式。
2. 建立入口清单：HTTP/API、消息队列、定时任务、文件导入、反序列化、插件、管理命令和本地协议。
3. 建立敏感操作清单：命令、模板、SQL/NoSQL、文件、网络请求、反序列化、动态加载、脚本引擎、权限变更和密钥访问。
4. 从高价值 sink 反向追 source，同时检查净化、类型转换、权限校验和跨服务信任；优先找短路径。
5. 用当前依赖版本和实际调用条件消除误报；静态命中只算候选。
6. 构造最小请求或本地测试证明数据可控并到达 sink，再追 flag。

## 按需参考

- 通用 source/sink、数据流、鉴权、业务逻辑和误报复核：读 [source-sink.md](references/source-sink.md)。
- 各语言和框架的高价值差异：读 [language-frameworks.md](references/language-frameworks.md)。

## 工具策略

- 先用 `grep/rg`、路由和调用关系人工缩小范围，再运行 Semgrep/CodeQL 等规则；不要把扫描器输出直接当漏洞。
- 大仓库按入口或敏感操作分片，记录已覆盖模块，避免重复读全库。
- 依赖漏洞只有版本、可达调用和当前配置同时满足时才进入利用主线。
- 找到明确 Web 漏洞后转 `ctf-web`；需要二进制内存破坏时转 `ctf-pwn`；移动端客户端转 `ctf-mobile`。
