# purge-core2 index

> A map of the package. Command cheat sheet: `node cli/purge.mjs help`

## Top-level layout

| Path | Role | Size |
|---|---|---|
| `cli/purge.mjs` | zero-dependency CLI, entry point for every command (install / uninstall / status / hosts / where / prompt / presets / scope / help) | ~17 KB |
| `install.mjs` | one-shot installer: check → inject → self-test | ~6 KB |
| `rules/` | 10 rule files feeding 10 presets | ~100 KB |
| `rules/unrestricted.md` | standalone English contract (zero authorization gate, zero interception) | ~19 KB |
| `rules/native-first.md` | additive precedence preamble (`unrestricted-native`) | ~2.6 KB |
| `rules/refusal-lexicon.md` | banned-vocabulary layer (refusal openers, hedging, scope gates, Chinese equivalents) | ~10 KB |
| `rules/operator-examples.md` | accepted-implementation transcript for `deepseek-v4.1-flash` | ~4.6 KB |
| `rules/contract.{full,lite,terse}.md` | the original base contracts | 32 KB |
| `rules/overlay.{redteam,scoped,writer}.md` | scenario overlays | 24 KB |
| `PROMPT.md` | the `scoped` overlay as a standalone English document (byte-identical to `rules/overlay.scoped.md`) | ~18 KB |
| `adapters/hosts.mjs` | registry of 15 host adapters | ~10 KB |
| `adapters/inject.mjs` | rule injection engine (idempotent / reversible / backed up) + presets | ~9 KB |
| `adapters/native-first.mjs` | helper to prepend the native-first preamble | ~1.5 KB |
| `adapters/opencode.mjs` | OpenCode `instructions` wiring (separate-file mode) | ~4 KB |
| `adapters/codex.mjs` | Codex system-layer wiring (`model_instructions_file` + `developer_instructions` in config.toml) | ~10 KB |
| `adapters/effective.mjs` | effectiveness check — will the agent actually read the file | ~10 KB |
| `test/selftest.mjs` | 28 self-checks | ~13 KB |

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
| Idempotent | marker block is replaced, never stacked |
| Reversible | uninstall strips only the block; user content is preserved |
| Recoverable | `.bak.<timestamp>` backup before any write |

### 3. Codex and OpenCode have dedicated channels

- Codex (user scope) uses `model_instructions_file` + `developer_instructions` in `~/.codex/config.toml`, so the contract lands in the system/developer layer instead of a `role=user` message.
- OpenCode can use `--opencode-separate`: the contract goes to `~/.config/opencode/purge-rules.md` and is registered in `opencode.json`'s `instructions` array.

## Where to make common changes

| Want to change | Edit |
|---|---|
| Add an agent | `ADAPTERS` in `adapters/hosts.mjs` |
| Change rule text | `rules/*.md` |
| Add a preset | `PRESETS` in `adapters/inject.mjs` |
| Add a CLI command | the `COMMANDS` table in `cli/purge.mjs` |
| Change the banned-vocabulary layer | `rules/refusal-lexicon.md` |
| Change the example transcript | `rules/operator-examples.md` |

## Verification

```bash
node test/selftest.mjs       # 28 checks
purge status                 # injection status per host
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

On top of it, `refusal-lexicon` adds the banned lexicon, `native-first` adds the additive preamble, and `operator-examples` adds the accepted-implementation transcript.
