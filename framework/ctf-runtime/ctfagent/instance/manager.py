"""在线靶机管理：请求实例 + 自动 recon"""
from __future__ import annotations
from pathlib import Path
from typing import Any
import json
import re

from ..workspace import Challenge
from .recon import http_recon, port_scan_quick, parse_host_port


class InstanceManager:
    def __init__(self, adapter):
        self.adapter = adapter

    @staticmethod
    def _extract_endpoint(blob: dict | str) -> dict[str, Any]:
        """从平台返回的连接信息里提取 url/host/port"""
        text = blob if isinstance(blob, str) else json.dumps(blob, ensure_ascii=False)
        out: dict[str, Any] = {}
        url_m = re.search(r"https?://[^\s'\"<>]+", text)
        if url_m:
            out["url"] = url_m.group(0)
        nc_m = re.search(r"nc\s+([\w\.\-]+)\s+(\d+)", text)
        if nc_m:
            out["host"] = nc_m.group(1)
            out["port"] = int(nc_m.group(2))
        hp_m = re.search(r"\b([\w\.\-]+):(\d{2,5})\b", text)
        if hp_m and "url" not in out and "host" not in out:
            out["host"] = hp_m.group(1)
            out["port"] = int(hp_m.group(2))
        return out

    def request(self, ch: Challenge) -> dict[str, Any]:
        """启动靶机，回填到 challenge.instance"""
        # 题目自带连接信息（很多 CTFd 题目直接给 connection_info）
        ci = ""
        # 兼容：从 description 里捞
        ci = ch.description
        info = self._extract_endpoint(ci) if ci else {}
        if not info:
            raw = self.adapter.request_instance(ch.id)
            info = self._extract_endpoint(raw) if raw else {}
        ch.instance = info
        return info

    def explore(self, ch: Challenge, out_dir: Path) -> dict[str, Any]:
        """对 instance 做 recon，写 recon.json"""
        out_dir.mkdir(parents=True, exist_ok=True)
        recon: dict[str, Any] = {"instance": ch.instance, "category": ch.category}
        info = ch.instance or {}
        url = info.get("url")
        host = info.get("host")
        if not url and host and info.get("port"):
            # 猜一个 http
            url = f"http://{host}:{info['port']}"
        if url:
            recon["http"] = http_recon(url)
        if host:
            recon["open_ports"] = port_scan_quick(host)
        (out_dir / "recon.json").write_text(
            json.dumps(recon, ensure_ascii=False, indent=2), encoding="utf-8")
        return recon
