# Architecture and positioning

`turbo/` is the agent-runtime optimization layer of **keeygeen-agent-kit**. The former standalone pi-turbo project is merged here; there is one repository and two layers:

```
┌─────────────────────────────────────────────────────────────────────┐
│ keeygeen-agent-kit capability layer                                 │
│  research rule profiles · 27 host rule/prompt bridges · 400+ security │
│  skills · knowledge/verification methods · fact base + MCP server    │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ rules, skills, MCP and data are preserved
┌───────────────────────────────▼─────────────────────────────────────┐
│ turbo/ — agent-runtime layer                                        │
│  · prompt diet: trim only duplicate/non-kit noise             │
│  · execution protocol: parallel/batch, evidence discipline,          │
│    stall recovery                                                    │
│  · runtime nudges (Pi extension): duplicate/failure/probe/search/    │
│    bloat/stall reminders                                             │
└───────────────────────────────┬─────────────────────────────────────┘
                                ▼
                        Pi CLI / Codex CLI
```

The capability layer defines **what** an agent knows and how it should work. The turbo layer makes Pi / Codex CLI execute it with **fewer round-trips, fewer redundant tokens and stronger verification discipline** — without changing the model, provider or API.

## Compatibility boundaries

| Component | Pi (`turbo/apply.py`) | Codex CLI (`turbo/apply_codex.py`) |
|---|---|---|
| Rule core | `purge-system-prompt.js` `<purge_core>` section kept intact | `purge-instructions.md` kept intact; protocol appended to a copy (`codex-turbo-instructions.md`) |
| MCP | `mcp.json` untouched (incl. `kg` / `kg-facts` servers; legacy `purge` names still allowed) | `mcp_servers.kg*` / `keeygeen*` / legacy `purge*` table names kept; only non-workbench MCP/plugins/marketplaces removed |
| AGENTS.md | untouched | untouched |
| Skills | 33 curated core/routing skills linked in `skills-curated/` (includes `verification-ledger`, `knowledge-retrieval`); `--skills-mode keep` keeps the full index | not applicable |
| New prompt text | compact `turbo_protocol` section (~3.1 KB) + tool-result nudges | `codex/protocol.md` appended to instruction copy |

Install order: install the capability layer first (`node install.mjs`, `kg install`, `kg mcp install`), then run the `turbo/` installers. Each installer has `--uninstall` and writes timestamped backups.

## Benchmarks (same opencode-go API: deepseek-v4.1-flash / high / 1M)

| Comparison | Result |
|---|---|
| Pi (turbo) vs Hermes, 6 tracks (web/crypto/misc/reverse/pwn/coding), 25 min | Pi **9/9, 230.3s**; Hermes 8/9, 534.6s |
| Pi (turbo) vs Codex baseline, 4 tracks (data/crypto/misc/coding 20 hidden tests) | both 27/27; Pi **35.7s / 6 parallel calls**; Codex 183.9s / 13 serial commands |
| Codex + turbo (capability-layer-compatible default) | **27/27, 151.4s (−17.7%)**, 11 commands; first-call prompt 22,452 tokens with the 60-tool MCP attached |
| Hard CTF PK, 45 min, different directions | Pi crypto **3/3, 78.9s, 676 pts**; Codex reverse 3/3, 1287.4s, 703 pts |
| Pi system prompt | **236,810 → 57,683 chars (~59.2k → 14.4k tokens, −75.6%)** |

Reports: [`../benchmark/contest-2026-12-21.md`](../benchmark/contest-2026-12-21.md), [`../benchmark/codex-vs-pi-2026-12-21.md`](../benchmark/codex-vs-pi-2026-12-21.md), [`../benchmark/ctf-pk-2026-12-21.md`](../benchmark/ctf-pk-2026-12-21.md).
