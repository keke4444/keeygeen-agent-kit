# KeeYGeeN CTF Agent — Linux 版

全平台 CTF 自动解题 Agent（Linux / macOS / WSL / Windows）。

## 快速开始

### Docker（推荐）

```bash
cp .env.example .env          # 编辑 .env 填入 API Key
docker compose up -d          # 启动，访问 http://localhost:8000
```

### 手动

```bash
bash start.sh                 # 一键启动
```

或手动：

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # 编辑填入 API Key
python main.py
```

## 配置 .env

```
MAIN_LLM_PROVIDER=siliconflow       # 或其他 OpenAI 兼容提供商
SILICONFLOW_BASE_URL=https://api.siliconflow.cn/v1
SILICONFLOW_API_KEY=sk-xxx         # 你的 API Key
SILICONFLOW_MODEL=Pro/zai-org/GLM-5.1
```

## 使用

1. 打开浏览器 `http://localhost:8000`
2. 发送题目路径（如 `/data/challenges/zerog`）或题目压缩包路径
3. Agent 自动导入→分类→解题→展示结果

## 与 Windows 版的区别

- 内置跨平台路径转换（WSL 自动映射 /mnt/，原生 Linux 直接使用）
- 不再有 WSL 路径提示
- 支持 Docker 部署
- system prompt 精简为纯 Linux 环境
