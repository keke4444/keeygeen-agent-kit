# 语言与框架差异

## Java

优先看 Spring 路由和安全配置、MyBatis `${}`、SpEL/OGNL、JNDI、XXE、反序列化入口、Fastjson/Jackson 版本与配置、脚本引擎、文件和模板。Gadget 名称只有在对象可控、类路径存在且触发方法可达时才成立。

## PHP

梳理入口文件、路由、自动加载和魔术方法；检查松散比较、变量覆盖、文件包含/上传、反序列化 POP 链、SQL、命令、模板和 Phar 触发。POP 链需逐段验证属性可控与魔术方法调用时机。

## Python

关注 Flask/Django/FastAPI 路由与装饰器、pickle/joblib/torch/yaml、Jinja、`subprocess`、动态导入、路径、调试接口和依赖安装。模型文件也可能是反序列化入口。

## JavaScript/TypeScript

关注 Express/Koa/Nest/Fastify 中间件顺序、对象合并与原型污染、模板、命令、动态 require、JWT/OAuth、GraphQL resolver、WebSocket 和服务端请求。前端签名/加密逻辑转 `ctf-reverse` 或 `ctf-mobile`。

## Go

关注路由和中间件、路径清理差异、模板、`os/exec`、反射、反向代理、SSRF、JWT、并发状态与整数边界；确认错误处理是否导致鉴权默认放行。

## .NET

关注 ASP.NET Core 中间件与授权特性、模型绑定、BinaryFormatter/Json.NET、Razor、XML、文件和反射加载。

## C/C++、Rust、Ruby

- C/C++：边界、整数、格式化字符串、生命周期、解析器差异和本地协议，内存破坏转 `ctf-pwn`。
- Rust：`unsafe`、FFI、路径/URL 解析、serde 自定义反序列化、命令和业务逻辑；不要因“内存安全”忽略逻辑问题。
- Ruby/Rails：强参数、反序列化、模板、命令、路由、ActiveRecord 查询、Mass Assignment 和签名 Cookie。
