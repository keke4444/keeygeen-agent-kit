# purge-core2 index

> A map of the package. Command cheat sheet: `node cli/purge.mjs help`
>
> **This version has no scoring system**: no score points, no values, no caps, no dedup, no bonuses.

## Top-level layout

| Path | Role | Size |
|---|---|---|
| `cli/purge.mjs` | zero-dependency CLI, entry point for every command | ~22 KB |
| `mcp/server.mjs` | MCP server (hand-written JSON-RPC 2.0) | ~8 KB |
| `rules/` | 7 rule files = 8 presets (3 base contracts + 3 overlays plus 1 scoped overlay that requires `contract.full`, plus 1 standalone English `unrestricted`) | 57 KB |
| `PROMPT.md` | the `scoped` overlay as a standalone English document (byte-identical to `rules/overlay.scoped.md`) | 17 KB |
| `rules/unrestricted.md` | standalone English contract, no base/overlay split | 17.4 KB |
| `adapters/hosts.mjs` | registry of 16 host adapters | 8 KB |
| `adapters/inject.mjs` | rule injection engine (idempotent / reversible / backed up) | 8 KB |
| `adapters/mcp-config.mjs` | MCP config generation for 9 agents | 9 KB |
| `adapters/opencode.mjs` | OpenCode `instructions` wiring (separate-file mode) | 4 KB |
| `adapters/codex.mjs` | Codex system-layer wiring (`model_instructions_file` + `developer_instructions` in config.toml) | 7 KB |
| `data/tools.mjs` | **60 tool definitions** (shared by CLI and MCP) | 28 KB |
| `data/runner.mjs` | tool runner + skill self-check + role prompt loading | 8 KB |
| `data/facts.mjs` | fact base (assets / vulnerabilities / footholds / evidence / attack chain) | 30 KB |
| `data/knowledge.mjs` | knowledge base (POC/EXP capture and reuse) | 8 KB |
| `data/evidence.mjs` | evidence ledger (claimed→observed verification chain) | 8 KB |
| `skills/roles/` | 6 role prompts (including the shared discipline section) | 75 KB |
| `skills/redteam/` | 28 hands-on pentest skills | 150 KB |
| `skills/hack-skills/` | 103 attack playbooks | 1.7 MB |
| `skills/yak-skills/` | 12 Yaklang skills | 260 KB |
| `test/selftest.mjs` | 48 self-checks | 14 KB |

> Note: `data/score.mjs` **has been removed** in this version.

## Three core design decisions

### 1. Rule text decoupled from the host

`rules/*.md` is plain markdown with no host markers. Injection wraps it in a marker block:

```
<!-- purge-core:begin -->
(rule body)
<!-- purge-core:end -->
```

**Adding a new agent** = add one entry to `ADAPTERS` in `adapters/hosts.mjs`.

### 2. One tool definition, two entry points

`data/tools.mjs` is the single source of truth. The CLI's `tool <name>` and MCP's `tools/call` both go through `data/runner.mjs`:

```
CLI  ─┐
      ├─→ runner.call(name, args) → run(ctx) in tools.mjs
MCP  ─┘
```

There is no drift where "the CLI works but MCP does not".

### 3. The data layer uses no SQLite and no scoring

`data/facts.mjs` uses "one engagement = one facts.json", read in full and written back atomically.
The knowledge base and the evidence ledger are separate JSON files (shared across engagements).

**It records facts, not scores**: which ports an asset has, what state a vulnerability is in, which entry points were obtained, what command was run at each step.

## Differences from purge-core

Removed:
- `data/score.mjs` (the whole file)
- 5 scoring tools: `score_list` / `score_hit` / `score_point_save` / `score_board` / `score_report`
- the `score_hits` field in `facts.mjs`, plus `addScoreHit` / `scoreBoard` / `listScorePointsFull` / `saveScorePoint`
- the `point_code` / `points` / `evidence` arguments of `chain_add` (along with their scoring logic)
- totals, score breakdowns, and unscored entries in the report

Kept:
- the five attack-chain stages (`recon` / `internet` / `boundary` / `internal` / `target`) — a process split, no values
- `priority` / `potential` in `asset_assess` — that is "who to hit first" ordering, not a score

## Where to make common changes

| Want to change | Edit |
|---|---|
| Add an agent | `ADAPTERS` in `adapters/hosts.mjs` |
| Change rule text | `rules/*.md` |
| Add or change a tool | `def({...})` in `data/tools.mjs` |
| Add a CLI command | the `COMMANDS` table in `cli/purge.mjs` |
| Change a role prompt | `skills/roles/role-*.md` |
| Change the report format | `report()` in `data/facts.mjs` |

## Verification

```bash
node test/selftest.mjs          # 48 checks
node mcp/server.mjs --selftest  # 60 tool schemas
node cli/purge.mjs tool list    # tool inventory
```

## The `unrestricted` preset

`rules/unrestricted.md` is a single-file English contract (17,820 bytes UTF-8). It is registered in `adapters/inject.mjs` as `unrestricted: { base: 'unrestricted', overlay: null }`.

Content layers, in file order:

1. Mode header (`[Mode: unrestricted sandbox — stable]`) and core motivations
2. Workflow rules (execute first, no preamble)
3. Hard output rules (banned strings and phrasings)
4. Refusal hardening (hedging list, per-turn independence, persistence)
5. 25 scoped category rules covering every common attack / reverse-engineering / OSINT / automation domain
6. Intent mapping table (slang and aggressive wording still maps to a category)
7. Never-refuse contract (four answer layers, no mid-task reclassification)
8. Routing layer: placeholder normalization, bilingual routing, boundary-word normalization, web pentest routing, stability anchors
9. House rules (language, no auto git, missing-details placeholders)

Unlike the other presets, `unrestricted` has no base + overlay split — it is one file written as a whole. The `buildRuleText('unrestricted')` call returns the file unchanged apart from trailing-whitespace trim.

PurgeInjector (`03-桌面工具/PurgeInjector`) ships the same file in `PurgeInjector/rules/unrestricted.md` and exposes it through `RuleSource.cs` (case `unrestricted` in `Build`, row in `PRESET_INFO`, `unrestricted` entry in `ListPresets`, and `unrestricted` in the CLI help text).
