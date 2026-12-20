# LDSK SRC Field Guide

本文件是辅助说明，核心工作流以 `../SKILL.md` 为准。不要把这里当成外部 AAA_SRC / redteam 映射表。

## 目录设计原则

- `ldsk-src` 是唯一主 skill。
- AAA_SRC 与 redteam 的能力已经写入 `SKILL.md` 主体。
- 不保留 `aaa/`、`redteam/` 两套 skill 目录，避免分发后依赖缺失。

## 使用重点

- 先确认授权范围。
- 再选择最短验证链路。
- 生产环境只做最小化证明。
- 所有输出必须包含修复与防御建议。
