"""KeeYGeeN CTF Agent — Linux 启动入口"""

import argparse
import os
import sys
from pathlib import Path

import uvicorn


def main():
    parser = argparse.ArgumentParser(description="KeeYGeeN CTF Agent Server")
    # 默认只绑定回环：未配置鉴权时禁止暴露到网络（Critical #1）。
    # 部署到 Kali 时用 --host 0.0.0.0 或 CTFAGENT_HOST 覆盖（见 deploy_kali.sh / systemd 单元）。
    parser.add_argument("--host", default=os.environ.get("CTFAGENT_HOST", "127.0.0.1"), help="监听地址")
    parser.add_argument("--port", type=int, default=int(os.environ.get("CTFAGENT_PORT", "8000")), help="监听端口")
    parser.add_argument("--root", default=None, help="数据根目录（默认 $CTFAGENT_ROOT 或 ./data）")
    args = parser.parse_args()

    # 数据目录
    root = args.root or os.environ.get("CTFAGENT_ROOT", str(Path.cwd() / "data"))
    os.makedirs(root, exist_ok=True)

    # 确保在项目目录
    os.chdir(Path(__file__).resolve().parent)

    # 导入并启动
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from ctfagent.web.server import create_app

    app = create_app(root)

    # 注意：只用 ASCII 输出——Windows 桌面壳以 GBK 编码捕获 stdout，emoji/中文会崩
    print("[KeeYGeeN] CTF Agent starting")
    print(f"  data dir: {root}")
    print(f"  listen:   http://{args.host}:{args.port}")

    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
