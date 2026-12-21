# turbo — agent-runtime optimization layer (Pi + Codex CLI)

**Merged from the former standalone `pi-turbo` project into [keeygeen-agent-kit](../README.md).**

`turbo/` makes the agent runtime underneath keeygeen-agent-kit faster and more reliable without changing the model, provider or API. It never deletes the capability layer: rule profiles, skills, knowledge methods, fact-base MCP and `kg*` MCP servers stay intact.

## What is inside

| Path | Purpose |
|---|---|
| `apply.py` | Pi installer/uninstaller: curated skill junctions (`skills-curated/`), `settings.json` skill root swap, installs `extension/pi-turbo/index.js` + `pi-turbo.json` (backup + state, `--uninstall`) |
| `extension/pi-turbo/index.js` | Pi extension: `before_agent_start` injects `turbo_protocol`; `tool_result` appends runtime nudges; optional `strictDuplicateBlock`; `message_end` tracks output/tool counts |
| `apply_codex.py` | Codex CLI installer/uninstaller: builds `codex-turbo-instructions.md` (purge instructions + protocol), points `model_instructions_file` at it, removes non-workbench MCP/plugin noise while keeping `kg*` MCP tables |
| `codex/protocol.md` | codex-turbo execution protocol text |
| `tests/extension.test.mjs` | 13 Node tests for the Pi extension |
| `tests/test_apply_codex.py` | 32 Python checks for the Codex installer |
| `benchmark/` | `measure_prompt.py`, `analyze_pi.py`, `analyze_codex.py`, competition/benchmark reports |
| `docs/` | `architecture.md`, `hermes-execution-port.md`, `workbench-extraction.md`, `codex-optimization.md` |

## Pi (`apply.py`)

- **Skills diet**: scans configured skill roots (426 `SKILL.md` files), picks 33 curated core/routing skills (including `verification-ledger` and `knowledge-retrieval`), links them in `<agent-dir>/skills-curated/` and points `settings.json` there. System prompt drops from **236,810 to 57,683 chars (~59.2k → 14.4k tokens, −75.6%)**; the capability layer's `<purge_core>` section stays.
- **Execution protocol (`turbo_protocol`, ~3.1 KB)**: parallel tool calls in one message; batch independent shell work; write reusable scripts once; compact output; evidence discipline (candidate ≠ answer until reproduced check/external receipt; validate answers literally; pointers are not evidence; stall rule).
- **Runtime nudges** appended to tool results: call-budget checkpoints (6/10/14/budget), duplicate calls, consecutive failures, repeated probe scripts, repeated command shapes, search spirals, output bloat, persistent single-call turns, 3-step stalls.
- **Config keys**: `systemSection`, `budget`, `duplicateGuard`, `errorGuard`, `probeGuard`, `commandShapeGuard`, `searchGuard`, `bloatGuard`, `stallGuard`, `strictDuplicateBlock`. Env: `PI_TURBO_BUDGET`, `PI_TURBO_STRICT`, `PI_TURBO_DISABLE_SECTION`, `PI_TURBO_CONFIG`.

```bash
python apply.py --dry-run       # preview
python apply.py                 # apply (backup + state)
python apply.py --uninstall     # restore
```

## Codex CLI (`apply_codex.py`)

- Appends `codex/protocol.md` to a copy of the existing `purge-instructions.md` (`codex-turbo-instructions.md`) and repoints `model_instructions_file`; the original file and `AGENTS.md` are untouched.
- Removes only non-workbench noise: `node_repl`, `cua_repl`, `[plugins.*]`, `[marketplaces.*]`; **keeps kit MCP servers (`kg`, `kg-*`, `keeygeen*`) and legacy `purge*` names** (use `--keep-mcp` to keep all).
- Measured on the 4-track benchmark (same opencode-go API): 27/27, **183.9s → 151.4s (−17.7%)**, commands 13 → 11; first-call prompt 22,452 tokens with the 60-tool fact-base MCP attached (18,126 before the MCP server was repointed to the repo's `mcp/server.mjs`; protocol +~1k, noise trimmed).

```bash
python apply_codex.py --dry-run # preview
python apply_codex.py           # apply (backup + state)
python apply_codex.py --uninstall
```

## Benchmarks at a glance (all same `opencode-go` / `deepseek-v4.1-flash` / high / 1M)

| Test | Pi (turbo) | Comparative |
|---|---|---|
| 6 tracks (web/crypto/misc/reverse/pwn/coding), 25 min | **9/9, 230.3s** | Hermes 8/9, 534.6s |
| Fresh 4 tracks (data/crypto/misc/coding 20 hidden tests) | **27/27, 35.7s**, 6 calls | Codex baseline 27/27, 183.9s |
| Codex + turbo (default) | — | **27/27, 151.4s** |
| Hard CTF PK, 45 min, crypto vs reverse | **3/3, 78.9s, 676 pts** | Codex reverse 3/3, 1287.4s, 703 pts |

Reports: [`benchmark/contest-2026-12-21.md`](benchmark/contest-2026-12-21.md), [`benchmark/codex-vs-pi-2026-12-21.md`](benchmark/codex-vs-pi-2026-12-21.md), [`benchmark/ctf-pk-2026-12-21.md`](benchmark/ctf-pk-2026-12-21.md).

## Verify

```bash
node tests/extension.test.mjs
python tests/test_apply_codex.py
python benchmark/measure_prompt.py
```

## License

MIT (see `LICENSE`). The surrounding keeygeen-agent-kit repository is Apache-2.0 with third-party skill exceptions listed in the top-level `NOTICE`.
