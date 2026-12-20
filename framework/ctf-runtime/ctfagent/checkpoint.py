"""解题进度存档管理模块。
移植自 BUUCTF_Agent，适配 KeeYGeeN CTF Agent 的 PMAgent 架构。
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)


class CheckpointManager:
    """管理解题流程中的存档文件。

    每个 challenge 根据 challenge_id 生成唯一存档路径，
    支持 save/load/exists/delete/list 操作。
    """

    def __init__(self, checkpoint_dir: str = "./checkpoints") -> None:
        self.checkpoint_dir = Path(checkpoint_dir)
        self.checkpoint_dir.mkdir(parents=True, exist_ok=True)

    def _get_path(self, challenge_id: str) -> Path:
        """根据 challenge ID 计算存档文件路径。"""
        md5_hash = hashlib.md5(challenge_id.encode("utf-8")).hexdigest()
        return self.checkpoint_dir / f"ckpt_{md5_hash}.json"

    def save(
        self,
        challenge_id: str,
        phase: str,
        challenge: Dict[str, Any],
        payload: Dict[str, Any],
        extra: Optional[Dict[str, Any]] = None,
    ) -> Path:
        """保存当前解题状态。

        Args:
            challenge_id: 唯一题目标识（如 "ZeroCTF:Crypto:lunar_lcg"）
            phase: 当前阶段（"primary"/"collaborator"/"helper"/"autonomous"）
            challenge: 题目信息字典
            payload: 当前解题结果
            extra: 额外上下文（黑板摘要等）
        """
        data = {
            "challenge_id": challenge_id,
            "phase": phase,
            "challenge": challenge,
            "payload": payload,
            "extra": extra or {},
            "saved_at": datetime.now().isoformat(),
        }
        path = self._get_path(challenge_id)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        logger.info("存档已保存: %s -> %s", challenge_id, path.name)
        return path

    def load(self, challenge_id: str) -> Optional[Dict[str, Any]]:
        """读取存档。"""
        path = self._get_path(challenge_id)
        if not path.exists():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if data.get("challenge_id") != challenge_id:
                logger.warning("存档题目不匹配，忽略")
                return None
            return data
        except (json.JSONDecodeError, OSError) as e:
            logger.error("读取存档失败: %s", e)
            return None

    def exists(self, challenge_id: str) -> bool:
        """检查存档是否存在。"""
        return self._get_path(challenge_id).exists()

    def delete(self, challenge_id: str) -> None:
        """删除存档。"""
        path = self._get_path(challenge_id)
        if path.exists():
            path.unlink()
            logger.info("存档已删除: %s", path.name)

    def list_all(self) -> List[Dict[str, Any]]:
        """列出所有存档元信息。"""
        results = []
        for f in sorted(self.checkpoint_dir.glob("ckpt_*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                results.append({
                    "challenge_id": data.get("challenge_id", "?"),
                    "phase": data.get("phase", "?"),
                    "saved_at": data.get("saved_at", ""),
                    "challenge_name": data.get("challenge", {}).get("name", "?"),
                    "has_flag": bool(data.get("payload", {}).get("flag")),
                    "file": f.name,
                })
            except Exception:
                continue
        return results
