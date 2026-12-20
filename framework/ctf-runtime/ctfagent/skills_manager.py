"""Skill 管理模块：发现、解析和加载 SKILL.md 文件。
移植自 BUUCTF_Agent，适配 KeeYGeeN CTF Agent。

参考 crush 的 skill 系统设计（agentskills.io 开放标准）。
每个 skill 是一个包含 YAML frontmatter 的 Markdown 文件。
"""

from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

import yaml

logger = logging.getLogger(__name__)


@dataclass
class SkillInfo:
    """Skill 的元数据和内容。"""
    name: str
    description: str
    content: str
    location: str


class SkillManager:
    """负责 skill 的发现、加载和查询。

    扫描 skills/ 目录下的 SKILL.md 文件，解析 YAML frontmatter，
    缓存 skill 内容，并提供格式化输出供 prompt 注入使用。
    """

    DEFAULT_SKILL_DIRS = [
        "./skills",
    ]

    def __init__(self, extra_paths: Optional[List[str]] = None) -> None:
        self._skills: Dict[str, SkillInfo] = {}
        self._dirs: List[str] = []
        self._loaded = False

        for d in self.DEFAULT_SKILL_DIRS:
            self._dirs.append(os.path.abspath(d))

        if extra_paths:
            for p in extra_paths:
                self._dirs.append(os.path.abspath(p))

    def load(self) -> None:
        if self._loaded:
            return

        for directory in self._dirs:
            if not os.path.isdir(directory):
                logger.debug("skill 目录不存在，跳过: %s", directory)
                continue
            self._scan_directory(directory)

        self._loaded = True
        logger.info("已加载 %d 个 skill", len(self._skills))

    def _scan_directory(self, directory: str) -> None:
        for root, _dirs, files in os.walk(directory):
            for file_name in files:
                if file_name.lower() == "skill.md":
                    file_path = os.path.join(root, file_name)
                    self._load_skill_file(file_path)

    def _load_skill_file(self, file_path: str) -> None:
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                raw = f.read()
        except Exception as error:
            logger.warning("读取 skill 文件失败 %s: %s", file_path, error)
            return

        frontmatter, body = self._parse_frontmatter(raw)
        if frontmatter is None:
            logger.warning("skill 文件缺少有效 frontmatter: %s", file_path)
            return

        # 兼容两种 frontmatter 风格：
        #  - name + description（CTF skills / 内置）
        #  - id + title（渗透测试 skills，如 web-assessment）
        name = str(frontmatter.get("name") or frontmatter.get("id") or "").strip()
        description = str(frontmatter.get("description") or frontmatter.get("title") or "").strip()

        if not name or not description:
            logger.warning("skill 文件缺少 name 或 description: %s", file_path)
            return

        skill = SkillInfo(
            name=name,
            description=description,
            content=body.strip(),
            location=file_path,
        )

        if name in self._skills:
            logger.warning(
                "skill 名称冲突 '%s'，后者覆盖前者: %s",
                name, file_path,
            )

        self._skills[name] = skill
        logger.info("已加载 skill: %s", name)

    @staticmethod
    def _parse_frontmatter(raw: str) -> tuple[Optional[Dict[str, Any]], str]:
        match = re.match(r"^---\s*\n(.*?)\n---\s*\n", raw, re.DOTALL)
        if not match:
            return None, raw

        yaml_str = match.group(1)
        body = raw[match.end():]

        try:
            data = yaml.safe_load(yaml_str)
        except yaml.YAMLError as error:
            logger.warning("YAML 解析失败: %s", error)
            return None, raw

        if not isinstance(data, dict):
            return None, raw

        return data, body

    def get_all(self) -> List[SkillInfo]:
        self.load()
        return sorted(self._skills.values(), key=lambda s: s.name)

    def get(self, name: str) -> Optional[SkillInfo]:
        self.load()
        return self._skills.get(name)

    def get_names(self) -> List[str]:
        self.load()
        return sorted(self._skills.keys())

    def get_for_category(self, category: str) -> Optional[SkillInfo]:
        """根据 CTF 分类获取对应 skill。"""
        self.load()
        cat_lower = category.lower()
        # 直接匹配
        if cat_lower in self._skills:
            return self._skills[cat_lower]
        # 模糊匹配
        for name, skill in self._skills.items():
            if name in cat_lower or cat_lower in name:
                return skill
        return None

    def search(
        self, query: str, limit: int = 8
    ) -> List[Dict[str, Any]]:
        """全文检索 skill 库（检索式接入的核心）。

        治本思路：skill 库是图书馆而非“按分类塞一本”——Agent 需要的是
        按当前题的具体特征（漏洞类型/协议/算法）检索相关知识，而不是
        只拿分类对应的那一个 skill。评分：名称命中 > 描述命中 > 正文命中，
        同时提取命中的章节标题，直接告诉 Agent 去读哪个文件/哪一节。
        """
        self.load()
        q = (query or "").lower().strip()
        terms = [t for t in re.split(r"\s+", q) if len(t) >= 2]
        if not terms:
            return []
        results: List[Dict[str, Any]] = []
        for skill in self._skills.values():
            name_l = skill.name.lower()
            desc_l = skill.description.lower()
            content_l = skill.content.lower()
            score = 0.0
            for t in terms:
                if t in name_l:
                    score += 3.0
                if t in desc_l:
                    score += 2.0
                score += min(content_l.count(t), 4) * 0.5
            if score <= 0:
                continue
            # 命中的章节标题：直接指出可读的知识点
            headings = [
                ln.lstrip("#").strip()
                for ln in skill.content.splitlines()
                if ln.startswith("#") and ln.lstrip("#").strip()
            ]
            matched_heads = [
                h for h in headings
                if any(t in h.lower() for t in terms)
            ][:5]
            results.append({
                "name": skill.name,
                "description": skill.description[:200],
                "score": round(score, 1),
                "matched_topics": matched_heads,
            })
        results.sort(key=lambda r: -r["score"])
        return results[:limit]

    def format_for_prompt(self, selected: Optional[List[str]] = None) -> str:
        """将 skill 内容格式化为可注入 prompt 的文本。"""
        self.load()

        skills_to_include = self.get_all()
        if selected:
            skills_to_include = [
                s for s in skills_to_include if s.name in selected
            ]

        if not skills_to_include:
            return ""

        parts: List[str] = []
        parts.append("以下是你可调用的 CTF 领域专业能力：")

        for skill in skills_to_include:
            part = f'<skill name="{skill.name}">'
            part += f"\n  <description>{skill.description}</description>"

            if skill.content:
                # 只保留 content 的核心部分（前 2000 字符）
                content_short = skill.content[:2000]
                if len(skill.content) > 2000:
                    content_short += "\n... (内容过长，已截断)"
                part += f"\n  <instructions>\n{content_short}\n  </instructions>"

            part += "\n</skill>"
            parts.append(part)

        return "\n\n".join(parts)

    # ── 兼容旧接口 ──
    @classmethod
    def discover(cls, skills_dir: str = "./skills") -> "SkillManager":
        """兼容旧接口：从目录发现 skills。"""
        return cls(extra_paths=[skills_dir])
