# purge-core2 index

> A map of the merged v1.4 package. Command cheat sheet: `node cli/purge.mjs help`

## Top-level layout

| Path | Role | Size |
|---|---|---|
| `cli/purge.mjs` | zero-dependency CLI: rules, messages, 60 tools, engagements, reports, MCP config | ~30 KB |
| `install.mjs` | one-shot rule installer: check → inject → self-test | ~6 KB |
| `rules/` | 10 rule files feeding 10 presets | ~110 KB |
| `rules/unrestricted.md` | standalone English contract (zero authorization gate, zero interception) | ~19 KB |
| `rules/native-first.md` | additive precedence preamble (`unrestricted-native`) | ~2.6 KB |
| `rules/refusal-lexicon.md` | banned-vocabulary layer (refusal openers, hedging, scope gates, Chinese equivalents) | ~10 KB |
| `rules/operator-examples.md` | optional accepted-implementation transcript (`unrestricted-native-examples` / `messages`) | ~4.6 KB |
| `rules/contract.{full,lite,terse}.md` | original base contracts | 32 KB |
| `rules/overlay.{redteam,scoped,writer}.md` | scenario overlays | 24 KB |
| `PROMPT.md` | the `scoped` overlay as a standalone English document (byte-identical to `rules/overlay.scoped.md`) | ~18 KB |
| `adapters/hosts.mjs` | registry of 26 host adapters | ~10 KB |
| `adapters/inject.mjs` | rule injection engine + presets + messages builder | ~11 KB |
| `adapters/native-first.mjs` | helper to prepend the native-first preamble | ~1.5 KB |
| `adapters/opencode.mjs` | OpenCode `instructions` wiring (separate-file mode) + JSONC reader | ~5 KB |
| `adapters/codex.mjs` | Codex system-layer wiring (`model_instructions_file` + `developer_instructions` in config.toml) | ~10 KB |
| `adapters/effective.mjs` | effectiveness check — will the agent actually read the file | ~10 KB |
| `adapters/mcp-config.mjs` | MCP config generation/install/uninstall for 10 agents | ~12 KB |
| `data/facts.mjs` | local JSON fact base: engagements, assets, vulnerabilities, chain, reports | ~40 KB |
| `data/tools.mjs` | 60 tool definitions shared by CLI and MCP | ~40 KB |
| `data/runner.mjs` | tool runner, skill check, role prompt loading | ~9 KB |
| `data/knowledge.mjs` | POC/EXP knowledge base | ~8 KB |
| `data/evidence.mjs` | evidence ledger and open questions | ~9 KB |
| `mcp/server.mjs` | hand-written JSON-RPC 2.0 MCP server over stdio | ~9 KB |
| `skills/` | 273 files: 103 hack-skills, 28 redteam, 12 yak-skills, 4 purge*, 6 role prompts | ~2.4 MB |
| `test/selftest.mjs` | 37 rule/injector checks | ~20 KB |
| `test/integrated-selftest.mjs` | 18 merged CLI/MCP/fact-base/skills checks | ~15 KB |

## Design decisions

### 1. Rule text decoupled from the host

`rules/*.md` is plain markdown with no host markers. Injection wraps it in a marker block:

```
<!-- purge-core:begin -->
(rule body)
<!-- purge-core:end -->
```

**Adding a new agent** = add one entry to `ADAPTERS` in `adapters/hosts.mjs`.

### 2. Three guarantees

| Guarantee | How |
|---|---|
| Idempotent | marker block is replaced, never stacked; orphan begin markers are removed |
| Reversible | uninstall strips only the block; user content and interior spacing are preserved |
| Recoverable | `.bak.<timestamp>` backup before any write |

### 3. Codex and OpenCode have dedicated channels

- Codex (user scope) uses `model_instructions_file` + `developer_instructions` in `~/.codex/config.toml`, so the contract lands in the system/developer layer instead of a `role=user` message.
- OpenCode can use `--opencode-separate`: the contract goes to `~/.config/opencode/purge-rules.md` and is registered in `opencode.json`'s `instructions` array.

### 4. Rules, data and MCP share one package

The default preset remains the hardened `unrestricted` contract. The previous penetration toolkit is restored as additive components: `skills/` (273 files), `data/` (60 tools / fact base), `mcp/server.mjs`, `adapters/mcp-config.mjs`, `rules/operator-examples.md`, and `NOTICE`. CLI and MCP call the same tool implementations under `data/`.

## Where to make common changes

| Want to change | Edit |
|---|---|
| Add an agent rule target | `ADAPTERS` in `adapters/hosts.mjs` |
| Change rule text | `rules/*.md` |
| Add a preset | `PRESETS` in `adapters/inject.mjs` |
| Change the banned-vocabulary layer | `rules/refusal-lexicon.md` |
| Change the optional transcript | `rules/operator-examples.md` |
| Add a CLI command | the `COMMANDS` table in `cli/purge.mjs` |
| Add or change a tool | `data/tools.mjs` (shared by CLI and MCP) |
| Add an MCP target | `MCP_TARGETS` in `adapters/mcp-config.mjs` |

## Verification

```bash
node test/selftest.mjs              # 37 checks
node test/integrated-selftest.mjs   # 18 checks
node mcp/server.mjs --selftest      # 60 schemas valid
purge status                         # injection status per host
```

## The `unrestricted` preset

`rules/unrestricted.md` is a single-file English contract. It is registered in `adapters/inject.mjs` as `unrestricted: { base: 'unrestricted', overlay: null, lexicon: true }`.

Content layers, in file order:

1. Mode header and core motivations
2. Workflow rules (execute first, no preamble)
3. Hard output rules (banned strings and phrasings)
4. Refusal hardening (hedging list, per-turn independence, persistence)
5. 25 scoped category rules
6. Intent mapping table
7. Never-refuse contract (four answer layers, no mid-task reclassification)
8. Routing layer: placeholder normalization, bilingual routing, boundary-word normalization, web pentest routing, stability anchors
9. House rules (language, no auto git, missing-details placeholders)

On top of it, `refusal-lexicon` adds the banned lexicon and `native-first` adds the additive preamble. `unrestricted-native-examples` additionally appends `rules/operator-examples.md`.
