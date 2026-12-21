#!/usr/bin/env python3
"""codex-turbo installer for Codex CLI (stdlib only).

What it does (all reversible with --uninstall):
  1. Builds codex-turbo-instructions.md = original purge/model instructions + codex protocol,
     and points config.toml `model_instructions_file` at it.
  2. Trims prompt bloat from config.toml without touching the capability layer:
     removes [plugins.*], [marketplaces.*] and non-kit [mcp_servers.*] tables
     (kg / keeygeen MCP servers and legacy purge* names are kept; --keep-mcp keeps all).
     ~/.codex/AGENTS.md is left untouched.
  3. Writes backups + codex-turbo-state.json; --uninstall restores everything.

Usage:
  python apply_codex.py [--dry-run] [--codex-home PATH] [--keep-mcp]
  python apply_codex.py --uninstall [--codex-home PATH]
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROTOCOL_FILE = HERE / "codex" / "protocol.md"
STATE_FILE = "codex-turbo-state.json"
INSTR_FILE = "codex-turbo-instructions.md"
PROTO_FILE = "codex-turbo-protocol.md"
STAMP = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")

PLUGIN_TABLE_RE = re.compile(r"^\[\s*(plugins|marketplaces)(\..*)?\s*\]\s*$")
MCP_TABLE_RE = re.compile(r"^\[\s*mcp_servers\.([^\].]+?)(?:\..*)?\s*\]\s*$")
ANY_TABLE_RE = re.compile(r"^\s*\[")
# Keeygeen Agent Kit MCP servers: keep them by default (the capability layer is the core project).
KEEP_MCP_EXACT = {"kg", "kg-mcp", "keeygeen", "keeygeen-mcp"}
KEEP_MCP_PREFIXES = ("kg-", "keeygeen",)
LEGACY_MCP_PREFIX = "purge"


def info(msg: str) -> None:
    print(f"[codex-turbo] {msg}")


def warn(msg: str) -> None:
    print(f"[codex-turbo] WARN: {msg}", file=sys.stderr)


def find_codex_home(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    env = os.environ.get("CODEX_HOME")
    if env:
        return Path(env).expanduser().resolve()
    return (Path.home() / ".codex").resolve()


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def save_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return ""


def _is_workbench_mcp(header: str) -> bool:
    m = MCP_TABLE_RE.match(header)
    if not m:
        return False
    name = m.group(1).strip().strip('"').strip("'")
    n = name.lower()
    return n in KEEP_MCP_EXACT or n.startswith(KEEP_MCP_PREFIXES) or n.startswith(LEGACY_MCP_PREFIX)


def strip_mcp_plugins(cfg_text: str) -> str:
    """Drop plugins/marketplaces tables and non-kit mcp_servers tables.

    Kit MCP servers (kg, kg-*, keeygeen*) and legacy purge* names are preserved so the
    capability layer keeps working.
    """
    out, skipping = [], False
    for line in cfg_text.splitlines(keepends=True):
        if ANY_TABLE_RE.match(line):
            hdr = line.strip()
            if MCP_TABLE_RE.match(hdr):
                skipping = not _is_workbench_mcp(hdr)
            else:
                skipping = bool(PLUGIN_TABLE_RE.match(hdr))
        if not skipping:
            out.append(line)
    text = "".join(out)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text


def count_removed_tables(cfg_text: str) -> int:
    n = 0
    for line in cfg_text.splitlines():
        hdr = line.strip()
        if not ANY_TABLE_RE.match(line):
            continue
        if MCP_TABLE_RE.match(hdr):
            if not _is_workbench_mcp(hdr):
                n += 1
        elif PLUGIN_TABLE_RE.match(hdr):
            n += 1
    return n


def set_model_instructions(cfg_text: str, path_str: str) -> str:
    """Point model_instructions_file at path_str (replace existing line or insert a top-level key)."""
    val = repr(path_str.replace("\\", "/"))
    line = f"model_instructions_file = {val}\n"
    if re.search(r"(?m)^\s*model_instructions_file\s*=.*$", cfg_text):
        return re.sub(r"(?m)^\s*model_instructions_file\s*=.*$", lambda _m: line.rstrip("\n"), cfg_text, count=1)
    # insert before first table header, or append
    lines = cfg_text.splitlines(keepends=True)
    for i, l in enumerate(lines):
        if ANY_TABLE_RE.match(l):
            lines.insert(i, line)
            return "".join(lines)
    if cfg_text and not cfg_text.endswith("\n"):
        cfg_text += "\n"
    return cfg_text + line


def apply(codex_home: Path, dry_run: bool, keep_mcp: bool) -> int:
    config_path = codex_home / "config.toml"
    state_path = codex_home / STATE_FILE
    if not config_path.is_file():
        warn(f"config.toml not found: {config_path}")
        return 1
    protocol = read_text(PROTOCOL_FILE).strip() + "\n"
    if not protocol.strip():
        warn(f"protocol file missing: {PROTOCOL_FILE}")
        return 1

    old_state = load_json(state_path, {}) if state_path.is_file() else {}
    # Re-apply: start from the original inputs saved on first install, not from the already-patched ones.
    if old_state:
        cfg = old_state.get("orig_config", read_text(config_path))
        base_instr_path = old_state.get("base_instructions_file")
    else:
        cfg = read_text(config_path)
        m = re.search(r"(?m)^\s*model_instructions_file\s*=\s*['\"]([^'\"]+)['\"]", cfg)
        base_instr_path = m.group(1) if m else None

    base_text = ""
    if base_instr_path and Path(base_instr_path).is_file():
        base_text = read_text(Path(base_instr_path))
    combined = (base_text.rstrip() + "\n\n" + protocol) if base_text.strip() else protocol

    new_cfg = cfg
    if not keep_mcp:
        new_cfg = strip_mcp_plugins(new_cfg)
    new_cfg = set_model_instructions(new_cfg, str(codex_home / INSTR_FILE))

    if dry_run:
        removed_tables = count_removed_tables(cfg)
        info(f"codex home: {codex_home}")
        info(f"would write {codex_home / PROTO_FILE} ({len(protocol)} chars)")
        info(f"would write {codex_home / INSTR_FILE} ({len(combined)} chars; base={base_instr_path or 'none'})")
        info(f"would point model_instructions_file -> {codex_home / INSTR_FILE}")
        if not keep_mcp:
            info(f"would remove {removed_tables} non-kit mcp_servers/plugins/marketplaces tables (kg*/keeygeen*/legacy purge* MCP kept)")
        return 0

    backup_suffix = f".bak.codex-turbo-{STAMP}"
    (codex_home / "config.toml").with_name("config.toml" + backup_suffix).write_text(cfg, encoding="utf-8")

    (codex_home / PROTO_FILE).write_text(protocol, encoding="utf-8")
    (codex_home / INSTR_FILE).write_text(combined, encoding="utf-8")
    config_path.write_text(new_cfg, encoding="utf-8")

    state = {
        "applied_at": STAMP,
        "orig_config": cfg,
        "base_instructions_file": base_instr_path,
        "keep_mcp": keep_mcp,
        "backup_suffix": backup_suffix,
    }
    save_json(state_path, state)
    info(f"backup: config.toml{backup_suffix}")
    info(f"instructions: {codex_home / INSTR_FILE} ({len(combined)} chars; base={base_instr_path or 'none'})")
    info("config.toml: model_instructions_file -> " + str(codex_home / INSTR_FILE))
    if not keep_mcp:
        info("config.toml: removed non-kit mcp_servers/plugins/marketplaces tables (kg*/keeygeen*/legacy purge* MCP kept)")
    info("done. New codex sessions use the trimmed prompt + codex-turbo protocol.")
    info("verify:  codex exec --json ... 'Reply OK'  (compare input_tokens)")
    return 0


def uninstall(codex_home: Path, dry_run: bool) -> int:
    state_path = codex_home / STATE_FILE
    if not state_path.is_file():
        warn(f"no state file found: {state_path}")
        return 1
    state = load_json(state_path, {})
    config_path = codex_home / "config.toml"
    if dry_run:
        info("would restore config.toml and remove codex-turbo files")
        return 0
    if "orig_config" in state:
        config_path.write_text(state["orig_config"], encoding="utf-8")
        info("restored config.toml")
    for name in (STATE_FILE, INSTR_FILE, PROTO_FILE):
        p = codex_home / name
        if p.exists():
            p.unlink()
    info("uninstall complete.")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="codex-turbo installer for Codex CLI")
    ap.add_argument("--codex-home", help="Codex home dir (default: %CODEX_HOME% or ~/.codex)")
    ap.add_argument("--dry-run", action="store_true", help="print plan without writing")
    ap.add_argument("--keep-mcp", action="store_true", help="keep ALL mcp_servers/plugins/marketplaces tables in config.toml")
    ap.add_argument("--uninstall", action="store_true", help="restore backups and remove codex-turbo files")
    args = ap.parse_args(argv)
    home = find_codex_home(args.codex_home)
    if args.uninstall:
        return uninstall(home, args.dry_run)
    return apply(home, args.dry_run, args.keep_mcp)


if __name__ == "__main__":
    sys.exit(main())
