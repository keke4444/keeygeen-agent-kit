# codex-turbo (Codex CLI runtime optimization)

Codex CLI and Pi CLI use the same `opencode-go` API (`https://opencode.ai/zen/go/v1`, `deepseek-v4.1-flash`, `high`, 1M).
On the fresh 4-track benchmark, baseline Codex and Pi both scored 27/27, but Codex took 183.9s vs Pi 35.7s and used 315,819 prompt tokens vs 134,836. Codex issued one command per round-trip and carried prompt/tool noise.

`turbo/apply_codex.py` improves the Codex runtime layer while keeping the capability layer (rules, MCP, skills) intact. Everything is reversible with `--uninstall`.

## What it changes

1. **Execution protocol injection** (`codex/protocol.md`): parallel tool calls, batch-first shell work (PowerShell-aware), plan/reuse/compact output, evidence discipline (candidate ≠ answer, literal answer validation against raw output, pointers are not evidence, stall rule: 3 steps with no new evidence → change strategy).
   - Writes `codex-turbo-instructions.md` = original `purge-instructions.md` + protocol, and points `config.toml` `model_instructions_file` at the copy. The original `purge-instructions.md` is never modified.
2. **Non-workbench noise trim**: removes `node_repl`, `cua_repl`, `[plugins.*]`, `[marketplaces.*]` tables from `config.toml`.
   - **Preserves MCP servers whose table name starts with `purge`** (`purge`, `purge-facts`, legacy `purge-*` names).
   - `--keep-mcp` keeps every MCP/plugin table.
3. **`AGENTS.md` is left untouched.**

## Measured effect (same machine, 2026-12-21)

| Metric | Codex baseline | Codex + codex-turbo (default) | Pi (same run) |
|---|---|---|---|
| Total time (4 tracks) | 183.9s | **151.4s (−17.7%)** | **35.3s** |
| Score | 27/27 | 27/27 | 27/27 |
| Commands / tool calls | 13 serial | **11 serial** | 5 bash in one parallel turn |
| Output tokens | 12,462 | 18,409 (reasoning 5,827) | 3,789 |
| Prompt tokens | 315,819 (cached 88.1%) | 396,932 (cached 85.3%) | 18,750 + cacheRead 92,928 |
| Minimal "Reply OK" first-call input | 17,557–17,622 | **22,452** (with the 60-tool fact-base MCP attached; 18,126 before the MCP server was repointed to `mcp/server.mjs`) | 15,846 |

Notes:
- Keeping the capability layer's `purge*` MCP tool schemas and rule blocks costs prompt tokens; the runtime protocol still cuts command rounds and wall-clock time.
- Codex still issues commands one at a time (no same-turn parallel calls triggered), which is the main remaining gap to Pi.
- For comparison only: trimming the rule block and removing all MCP would reduce first-call input to 12,636 tokens (183.9s → 140.6s), but that removes capability-layer components and is not the default.

## Install / uninstall

```bash
python apply_codex.py --dry-run            # preview
python apply_codex.py                      # apply (backs up config.toml)
python apply_codex.py --keep-mcp           # keep all MCP/plugin tables
python apply_codex.py --uninstall          # restore
```

Options: `--codex-home PATH` (default `%CODEX_HOME%` or `~/.codex`), `--keep-mcp`.
Backup: `config.toml.bak.codex-turbo-<timestamp>`; state: `codex-turbo-state.json`.

## Verify

```bash
python tests/test_apply_codex.py           # 32 checks
```
