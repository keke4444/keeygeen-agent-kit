"""MCP Bridge: 把 DSH 的 reverse-skill 与 redteam-model 技能暴露给 KeeYGeeN。

通过 stdio JSON-RPC 通信，兼容 DSH 的 @deepseek-ai/dsh-mcp-client。

覆盖范围（按磁盘实际结构，不再是写死的数字）：
  reverse  : <项目>/skills_dsh_reverse/skills/**/SKILL.md   （递归，含嵌套技能）
  redteam  : <项目>/skills_dsh_redteam/modes/<mode>/         （preset.yml + agent.cordis.yml + refs/ + skills/）

注意：本桥只提供**技能文档只读访问**，不执行 DSH 的运行时、工具或插件。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

# 确保项目根目录在 sys.path 中
PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

REVERSE_SKILLS_DIR = PROJECT_ROOT / "skills_dsh_reverse" / "skills"
# dsh-reverse-skill 的 SKILL.md 分布在两个根下：skills/（主技能集）与
# CTF-Sandbox-Orchestrator/（下游 competition-* 技能 + 总编排器）。只扫前者会漏掉一半。
REVERSE_SKILL_ROOTS: list[tuple[Path, str]] = [
    (REVERSE_SKILLS_DIR, ""),
    (PROJECT_ROOT / "skills_dsh_reverse" / "CTF-Sandbox-Orchestrator", "ctf-sandbox/"),
]
REDTEAM_MODES_DIR = PROJECT_ROOT / "skills_dsh_redteam" / "modes"

SERVER_INFO = {
    "name": "keeygeen-dsh-skills",
    "version": "1.1.0",
    "description": "DSH Skill Bridge: read-only access to reverse-skill SKILL.md and redteam-model modes",
}


def _read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""


def _parse_front_matter(text: str) -> dict[str, str]:
    """解析 Markdown 的 YAML front matter（只要 name/description/tags）。

    很多 SKILL.md 首行是 front matter 分隔符 `---`，直接取首行会得到 "---"。
    """
    meta: dict[str, str] = {}
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return meta
    for ln in lines[1:]:
        if ln.strip() == "---":
            break
        m = re.match(r"^\s*(name|description|tags)\s*:\s*(.+?)\s*$", ln)
        if not m:
            continue
        val = m.group(2).strip().strip('"').strip("'").strip()
        if val:
            meta[m.group(1)] = val
    return meta


def _first_heading(text: str) -> str:
    """取第一个非空、非分隔符的 Markdown 标题（没有标题就退回首段文字）。"""
    for ln in text.split("\n"):
        s = ln.strip()
        if not s or s == "---":
            continue
        if s.startswith("#"):
            return s.lstrip("#").strip()
        return s[:200]
    return ""


def _skill_meta(md_path: Path) -> dict[str, str]:
    text = _read_text(md_path)
    fm = _parse_front_matter(text)
    desc = fm.get("description") or _first_heading(text)
    return {
        "name": fm.get("name") or md_path.parent.name,
        "description": desc,
        "tags": fm.get("tags", ""),
    }


def _extract_persona(agent_yml: Path) -> str:
    """从 agent.cordis.yml 的 `- id: persona` 行里取出 `config.prefix` 文本块。

    该文件含 `!!js` 标签，不能用 yaml.safe_load，这里做定向文本提取。
    """
    lines = _read_text(agent_yml).split("\n")
    in_persona = False
    for i, ln in enumerate(lines):
        if not in_persona:
            if ln.strip() == "- id: persona":
                in_persona = True
            continue
        if ln.startswith("- id:"):  # 进入下一个顶层条目
            break
        m = re.match(r"^(\s*)prefix:\s*\|-?\s*$", ln)
        if not m:
            continue
        base = len(m.group(1))
        out: list[str] = []
        for sub in lines[i + 1:]:
            if not sub.strip():
                out.append("")
                continue
            indent = len(sub) - len(sub.lstrip(" "))
            if indent <= base:
                break
            out.append(sub[base + 2:] if len(sub) > base + 2 else sub.strip())
        return "\n".join(out).strip()
    return ""


def _parse_preset_yml(preset_yml: Path) -> dict[str, str]:
    """preset.yml 是简单的 name/description 键值，手工解析避免引入依赖。"""
    out: dict[str, str] = {}
    for ln in _read_text(preset_yml).split("\n"):
        m = re.match(r"^\s*(name|description)\s*:\s*(.+?)\s*$", ln)
        if m:
            out[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return out


def _rmtree_listing(dir_path: Path) -> list[str]:
    try:
        return sorted(p.name for p in dir_path.iterdir())
    except OSError:
        return []


def load_skill_manifest() -> dict[str, Any]:
    """扫描并加载技能元数据。

    reverse_skills 的 key 是相对 skills/ 的 posix 路径（顶层技能就是技能名），
    redteam_modes 的 key 是模式目录名。
    """
    manifest: dict[str, Any] = {"reverse_skills": {}, "redteam_modes": {}}

    if REVERSE_SKILLS_DIR.exists() or REVERSE_SKILL_ROOTS:
        for root, prefix in REVERSE_SKILL_ROOTS:
            if not root.exists():
                continue
            for md in sorted(root.rglob("SKILL.md")):
                rel = md.parent.relative_to(root).as_posix()
                info = _skill_meta(md)
                # 根目录自身的 SKILL.md（rel == "."）用其 front matter name 作为 key，
                # 否则会得到空字符串这一不合法技能名。
                key = prefix + (info["name"] if rel == "." else rel)
                manifest["reverse_skills"][key] = {
                    "path": str(md),
                    "name": info["name"],
                    "description": info["description"],
                    "tags": info["tags"],
                }

    if REDTEAM_MODES_DIR.exists():
        for mode_dir in sorted(REDTEAM_MODES_DIR.iterdir()):
            if not mode_dir.is_dir():
                continue
            preset = _parse_preset_yml(mode_dir / "preset.yml")
            if not preset and not (mode_dir / "agent.cordis.yml").exists():
                continue
            manifest["redteam_modes"][mode_dir.name] = {
                "path": str(mode_dir),
                "name": preset.get("name") or mode_dir.name,
                "description": preset.get("description") or "",
                "has_persona": (mode_dir / "agent.cordis.yml").exists(),
                "refs": _rmtree_listing(mode_dir / "refs"),
                "skills": _rmtree_listing(mode_dir / "skills"),
            }

    return manifest


def _text(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, str):
        payload = json.dumps(payload, ensure_ascii=False, indent=2)
    return {"content": [{"type": "text", "text": payload}]}


def _error(message: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": message}], "isError": True}


def tool_definitions() -> list[dict[str, Any]]:
    """工具定义。描述里的数量由磁盘实际扫描得出，不再写死。"""
    manifest = load_skill_manifest()
    n_rev = len(manifest["reverse_skills"])
    n_rt = len(manifest["redteam_modes"])
    mode_names = sorted(manifest["redteam_modes"].keys())
    return [
        {
            "name": "dsh_list_skills",
            "description": (
                f"列出 DSH 技能（当前磁盘实际：reverse-skill {n_rev} 个、"
                f"redteam-model {n_rt} 个模式）。只读文档，不执行 DSH 运行时。"
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "enum": ["all", "reverse", "redteam"],
                        "default": "all",
                        "description": "技能类别：all=全部, reverse=逆向技能, redteam=红队模式",
                    }
                },
            },
        },
        {
            "name": "dsh_get_skill",
            "description": (
                "读取指定技能的完整内容。reverse 返回 SKILL.md 正文；"
                "redteam 返回 preset 元信息 + persona 系统提示词 + refs/skills 索引。"
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "skill_name": {
                        "type": "string",
                        "description": "技能名（reverse 的相对路径，如 'reverse-engineering'；或 redteam 模式名，如 'pentest'）",
                    },
                    "category": {"type": "string", "enum": ["reverse", "redteam"]},
                },
                "required": ["skill_name", "category"],
            },
        },
        {
            "name": "dsh_search_skills",
            "description": "按关键词在技能名称、描述、标签中搜索；无命中时回退到正文全文搜索。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "keyword": {"type": "string", "description": "关键词，如 'pwn'、'web'、'kerberos'"},
                    "limit": {"type": "integer", "default": 20, "description": "最多返回条数"},
                },
                "required": ["keyword"],
            },
        },
        {
            "name": "dsh_apply_workflow",
            "description": (
                "取出某个 redteam 模式的工作流材料（persona + refs 索引 + skills 索引），"
                "供当前解题上下文参考。纯文本输出，不会在 DSH 侧真正切换模式。"
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "mode": {"type": "string", "enum": mode_names or ["pentest"]},
                    "context": {"type": "string", "description": "当前解题上下文（可空）"},
                },
                "required": ["mode"],
            },
        },
    ]


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    manifest = load_skill_manifest()

    if name == "dsh_list_skills":
        category = arguments.get("category", "all")
        result: dict[str, Any] = {}
        if category in ("all", "reverse"):
            result["reverse_skills"] = manifest["reverse_skills"]
        if category in ("all", "redteam"):
            result["redteam_modes"] = manifest["redteam_modes"]
        return _text(result)

    if name == "dsh_get_skill":
        skill_name = str(arguments.get("skill_name", "")).strip()
        category = arguments.get("category", "")
        if category == "reverse":
            info = manifest["reverse_skills"].get(skill_name)
            if not info:
                near = [k for k in manifest["reverse_skills"] if skill_name in k][:8]
                return _error(f"未找到逆向技能 '{skill_name}'。" + (f"相近：{near}" if near else ""))
            body = _read_text(Path(info["path"]))
            header = f"# {info['name']}\n\n路径: {info['path']}\n描述: {info['description']}\n"
            if info.get("tags"):
                header += f"标签: {info['tags']}\n"
            return _text(header + "\n---\n\n" + body)

        if category == "redteam":
            info = manifest["redteam_modes"].get(skill_name)
            if not info:
                return _error(
                    f"未找到红队模式 '{skill_name}'。可用：{sorted(manifest['redteam_modes'])}"
                )
            mode_dir = Path(info["path"])
            out = [f"# {info['name']}（模式 {skill_name}）", "", info["description"], ""]
            persona = _extract_persona(mode_dir / "agent.cordis.yml")
            out.append("## Persona（系统提示词）")
            out.append(persona or "（未在 agent.cordis.yml 中找到 persona.prefix）")
            out.append("")
            out.append("## refs/（参考资料）")
            out.extend(f"- {r}" for r in info["refs"] or ["（无）"])
            out.append("")
            out.append("## skills/（该模式自带技能）")
            out.extend(f"- {s}" for s in info["skills"] or ["（无）"])
            return _text("\n".join(out))

        return _error("category 必须是 'reverse' 或 'redteam'")

    if name == "dsh_search_skills":
        keyword = str(arguments.get("keyword", "")).strip()
        limit = int(arguments.get("limit") or 20)
        if not keyword:
            return _error("keyword 不能为空")
        kw = keyword.lower()
        hits: list[dict[str, Any]] = []

        for key, info in manifest["reverse_skills"].items():
            hay = f"{key} {info.get('name','')} {info.get('description','')} {info.get('tags','')}".lower()
            if kw in hay:
                hits.append({"category": "reverse", "name": key,
                             "description": info.get("description", ""), "path": info["path"]})
        for key, info in manifest["redteam_modes"].items():
            hay = f"{key} {info.get('name','')} {info.get('description','')}".lower()
            if kw in hay:
                hits.append({"category": "redteam", "name": key,
                             "description": info.get("description", ""), "path": info["path"]})

        # 元数据没命中时回退正文搜索（只搜 reverse 的 SKILL.md，避免大量 IO）
        if not hits:
            for key, info in manifest["reverse_skills"].items():
                text = _read_text(Path(info["path"]))
                if kw in text.lower():
                    idx = text.lower().find(kw)
                    snippet = text[max(0, idx - 80): idx + 160].replace("\n", " ")
                    hits.append({"category": "reverse", "name": key, "snippet": snippet,
                                 "path": info["path"]})
                if len(hits) >= limit:
                    break

        if not hits:
            return _text(f"未找到包含关键词 '{keyword}' 的技能")
        return _text({"keyword": keyword, "count": len(hits), "hits": hits[:limit]})

    if name == "dsh_apply_workflow":
        mode = str(arguments.get("mode", "")).strip()
        context = str(arguments.get("context") or "")
        info = manifest["redteam_modes"].get(mode)
        if not info:
            return _error(f"未找到工作模式 '{mode}'。可用：{sorted(manifest['redteam_modes'])}")
        mode_dir = Path(info["path"])
        parts = [f"# 工作流材料：{info['name']}（{mode}）", ""]
        if context:
            parts += ["## 当前上下文", context, ""]
        persona = _extract_persona(mode_dir / "agent.cordis.yml")
        parts += ["## Persona（角色与方法论）", persona or "（未找到 persona.prefix）", ""]
        parts += ["## refs/（参考资料索引）"]
        parts += [f"- {r}" for r in info["refs"] or ["（无）"]]
        parts += ["", "## skills/（自带技能索引）"]
        parts += [f"- {s}" for s in info["skills"] or ["（无）"]]
        parts += ["", "_说明：这是文档材料，不会在 DSH 侧切换模式。_"]
        return _text("\n".join(parts))

    return _error(f"未知工具 '{name}'")


def main() -> None:
    """MCP stdio 主循环"""
    for line in sys.stdin:
        try:
            request = json.loads(line)
            method = request.get("method")
            params = request.get("params", {})
            req_id = request.get("id")

            if method == "initialize":
                response = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": {"tools": {}},
                        "serverInfo": SERVER_INFO,
                    },
                }
            elif method == "tools/list":
                response = {"jsonrpc": "2.0", "id": req_id,
                            "result": {"tools": tool_definitions()}}
            elif method == "tools/call":
                try:
                    result = call_tool(params.get("name", ""), params.get("arguments", {}))
                    response = {"jsonrpc": "2.0", "id": req_id, "result": result}
                except Exception as e:  # noqa: BLE001 - 单次调用失败不应终止服务
                    response = {"jsonrpc": "2.0", "id": req_id,
                                "error": {"code": -32603, "message": f"Tool execution failed: {e}"}}
            elif method in ("notifications/initialized", "initialized"):
                continue
            else:
                response = {"jsonrpc": "2.0", "id": req_id,
                            "error": {"code": -32601, "message": f"Method not found: {method}"}}

            print(json.dumps(response, ensure_ascii=False), flush=True)

        except json.JSONDecodeError:
            continue
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"jsonrpc": "2.0", "id": None,
                              "error": {"code": -32700, "message": f"Parse error: {e}"}},
                             ensure_ascii=False), flush=True)


def _selftest() -> int:
    """不经过 MCP 协议直接自检，便于部署后验证。"""
    manifest = load_skill_manifest()
    rev = manifest["reverse_skills"]
    rt = manifest["redteam_modes"]
    print(f"reverse skills: {len(rev)}")
    empty = [k for k, v in rev.items() if not v["description"] or v["description"] == "---"]
    print(f"  空/--- 描述: {len(empty)} {empty[:5]}")
    print(f"  样例: {list(rev.items())[:2]}")
    print(f"redteam modes: {len(rt)}")
    for k, v in list(rt.items())[:3]:
        print(f"  {k}: {v['name']} | refs={len(v['refs'])} skills={v['skills']}")
    persona = _extract_persona(REDTEAM_MODES_DIR / "ctf-solver" / "agent.cordis.yml")
    print(f"persona(ctf-solver) 长度: {len(persona)}")
    print(f"  开头: {persona[:100]!r}")
    search = json.loads(call_tool("dsh_search_skills", {"keyword": "pwn"})["content"][0]["text"])
    print(f"search 'pwn' 命中: {search.get('count')} -> {[h['name'] for h in search.get('hits', [])][:6]}")
    return 0


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        raise SystemExit(_selftest())
    main()
