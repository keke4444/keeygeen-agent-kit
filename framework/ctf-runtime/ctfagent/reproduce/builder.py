"""复现脚手架：基于 recon 推断生成 docker-compose / 重放脚本"""
from __future__ import annotations
from pathlib import Path
from typing import Any


COMPOSE_TPL_WEB = """# 由 ctfagent 生成：仅供后期复现，非真实题目镜像
# 题目：{name}
# 提示：把题目实际镜像填进 image 字段；本模板默认起一个 Nginx 占位
version: "3.8"

services:
  challenge:
    image: nginx:alpine   # TODO: 换成题目实际镜像
    container_name: ctf_{slug}
    ports:
      - "{port}:80"
    restart: unless-stopped
    volumes:
      - ./www:/usr/share/nginx/html:ro

  # 解题客户端容器（可选）
  solver:
    image: python:3.11-slim
    container_name: solver_{slug}
    working_dir: /work
    volumes:
      - ../solve:/work
    command: ["sleep", "infinity"]
    depends_on: [challenge]
"""

REPLAY_TPL = """#!/usr/bin/env python3
\"\"\"重放/解题脚本骨架。auto 模式产物会自动追加进来。\"\"\"
import requests

URL = "{url}"

def main():
    s = requests.Session()
    r = s.get(URL, timeout=15)
    print(r.status_code, len(r.text))
    # TODO: 在这里粘贴 payload
    # r = s.post(URL + "/login", data={{"u":"admin","p":"admin"}})
    # print(r.text[:500])

if __name__ == "__main__":
    main()
"""

NC_REPLAY_TPL = """#!/usr/bin/env python3
from pwn import remote   # noqa
HOST, PORT = "{host}", {port}
io = remote(HOST, PORT)
io.recvuntil(b">")
io.sendline(b"PAYLOAD_HERE")
print(io.recvall(timeout=3).decode(errors='replace'))
"""


def build(challenge: dict[str, Any], recon: dict[str, Any] | None,
          out_dir: Path) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    inst = challenge.get("instance") or {}
    cat = challenge.get("category", "")
    slug = challenge.get("name", "x").replace(" ", "_")[:32]

    if cat == "Web" or inst.get("url") or "http" in (recon or {}):
        url = inst.get("url") or ((recon or {}).get("http") or {}).get("url", "")
        port = 8080
        if url:
            try:
                from urllib.parse import urlparse
                p = urlparse(url).port
                if p:
                    port = p
            except Exception:
                pass
        compose = COMPOSE_TPL_WEB.format(name=challenge.get("name", ""),
                                          slug=slug, port=port)
        cf = out_dir / "docker-compose.yml"
        cf.write_text(compose, encoding="utf-8")
        written.append(cf)
        (out_dir / "www").mkdir(exist_ok=True)
        replay = REPLAY_TPL.format(url=url or "http://localhost:8080")
        rf = out_dir / "replay.py"
        rf.write_text(replay, encoding="utf-8")
        written.append(rf)

    if cat == "Pwn" or (inst.get("host") and inst.get("port")):
        rf = out_dir / "replay.py"
        rf.write_text(NC_REPLAY_TPL.format(host=inst.get("host", "127.0.0.1"),
                                            port=inst.get("port", 9999)),
                       encoding="utf-8")
        written.append(rf)

    readme = out_dir / "README.md"
    readme.write_text(
        f"# 复现脚手架：{challenge.get('name','')}\n\n"
        "1. 把真实题目镜像/二进制放进来\n"
        "2. `docker compose up -d`（如有）\n"
        "3. 运行 `python replay.py` 触发漏洞\n",
        encoding="utf-8")
    written.append(readme)
    return written
