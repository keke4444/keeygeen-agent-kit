# purge-core2 index

> Package map for v2.1.0 — a cyber capability enhancement, penetration-testing and multi-agent orchestration workbench for security researchers. Command cheat sheet: `node cli/purge.mjs help`

## Top-level layout

| Path | Role | Size |
|---|---|---|
| `README.md` | English overview, profile reference, CLI, MCP and researcher positioning | ~18 KB |
| `CYBER_RESEARCH.md` | Security-researcher handbook: capability model, engagement loop, roles, habits and extension guide | ~12 KB |
| `ORCHESTRATION.md` | Parent/child multi-agent protocol, 16 MCP tools, host-native child setup, external agent executors and handoff lifecycle | ~22 KB |
| `FRAMEWORK_EXTRACTION.md` | Provenance and exclusions for the sanitized DSH/agent runtime extract under `framework/` | ~6 KB |
| `orchestration/` | `TeamRuntime`, crash-safe JSON task board, concurrent orchestration MCP server, host adapters, real external executors (`executors.mjs`), worker bridge (`workers.mjs`), protocol and rules | ~110 KB |
| `framework/dsh/` | Extracted `keeygeen-ctf` / `keeygeen-pentest` presets, 17 plugins, native runtime, shared skills, host patch reference | ~4 MB |
| `framework/mcp/` | Extracted `keeygeen-pentest-mcp`, agent-control MCP, DSH compat reference and Python MCP servers | ~0.8 MB |
| `framework/ctf-runtime/` | Extracted KeeYGeeN CTF agent runtime source (model weights and user data excluded) | ~1 MB |
| `framework/skills/` | Additional extracted skills: 150 unique DSH red-team, 37 CTF, 31 pentest, 4 shared | ~7.8 MB |
| `INSTALL.md` | Installation, verification, MCP setup and troubleshooting | ~6 KB |
| `cli/purge.mjs` | zero-dependency CLI: profiles, messages, 60 tools, engagements, reports, MCP config | ~39 KB |
| `install.mjs` | one-shot rule profile installer: check → inject → self-test | ~6 KB |
| `rules/` | 10 rule files feeding 10 research profiles | ~110 KB |
| `rules/unrestricted.md` | standalone English research delivery contract | ~19 KB |
| `rules/native-first.md` | additive precedence preamble (`unrestricted-native`) | ~2.6 KB |
| `rules/refusal-lexicon.md` | delivery guardrail layer (hedging, refusal-shaped output, scope drift) | ~10 KB |
| `rules/operator-examples.md` | optional accepted-implementation transcript (`unrestricted-native-examples` / `messages`) | ~4.6 KB |
| `rules/contract.{full,lite,terse}.md` | base contracts | 32 KB |
| `rules/overlay.{redteam,scoped,writer}.md` | scenario overlays | 24 KB |
| `PROMPT.md` | the `scoped` overlay as a standalone English document (byte-identical to `rules/overlay.scoped.md`) | ~18 KB |
| `adapters/hosts.mjs` | registry of 26 host adapters | ~10 KB |
| `adapters/inject.mjs` | profile assembly, injection engine and messages builder | ~11 KB |
| `adapters/native-first.mjs` | helper to prepend the native-first preamble | ~1.5 KB |
| `adapters/opencode.mjs` | OpenCode `instructions` wiring + JSONC reader | ~5 KB |
| `adapters/codex.mjs` | Codex system-layer wiring (`model_instructions_file` + `developer_instructions`) | ~10 KB |
| `adapters/effective.mjs` | effectiveness check — will the agent actually read the file | ~10 KB |
| `adapters/mcp-config.mjs` | MCP config generation, install and uninstall for 10 agents | ~12 KB |
| `data/facts.mjs` | local JSON fact base: engagements, assets, vulnerabilities, chain, reports | ~40 KB |
| `data/tools.mjs` | 60 tool definitions shared by CLI and MCP | ~40 KB |
| `data/runner.mjs` | tool runner, skill check and role prompt loading | ~9 KB |
| `data/knowledge.mjs` | POC/EXP knowledge base | ~8 KB |
| `data/evidence.mjs` | evidence ledger and open questions | ~9 KB |
| `mcp/server.mjs` | hand-written JSON-RPC 2.0 MCP server over stdio | ~9 KB |
| `skills/` | 273 files: 103 hack-skills, 28 redteam, 12 yak-skills, 4 purge*, 6 role prompts | ~2.4 MB |
| `test/selftest.mjs` | 37 rule and injector checks | ~20 KB |
| `test/integrated-selftest.mjs` | 18 merged CLI, MCP, fact-base and skills checks | ~15 KB |
| `test/orchestration-selftest.mjs` | 38 orchestration, task-board, MCP, executor, worker and host-adapter checks | ~40 KB |

## Design decisions

### 1. Research profiles decoupled from hosts

`rules/*.md` is plain markdown with no host markers. Injection wraps the assembled profile in a marker block:

```
<!-- purge-core:begin -->
(rule body)
<!-- purge-core:end -->
```

**Adding a new agent** = add one entry to `ADAPTERS` in `adapters/hosts.mjs`.

### 2. Three injection guarantees

| Guarantee | How |
|---|---|
| Idempotent | marker block is replaced, never stacked; orphan begin markers are removed |
| Reversible | uninstall strips only the block; user content and interior spacing are preserved |
| Recoverable | `.bak.<timestamp>` backup before any write |

### 3. Codex and OpenCode have dedicated channels

- Codex (user scope) uses `model_instructions_file` + `developer_instructions` in `~/.codex/config.toml`, so the profile lands in the system/developer layer instead of a `role=user` message.
- OpenCode can use `--opencode-separate`: the profile goes to `~/.config/opencode/purge-rules.md` and is registered in `opencode.json`'s `instructions` array.

### 4. Research workbench layers share one package

The default profile remains `unrestricted`. The security-research components are exposed as additive modules: `skills/` (273 files), `data/` (60 tools and fact base), `mcp/server.mjs`, `adapters/mcp-config.mjs`, `rules/operator-examples.md` and `NOTICE`. CLI and MCP call the same tool implementations under `data/`.

### 5. v1.5 repositioning

v1.5 updates the public positioning, package metadata, CLI banner and documentation for security researchers under the **Cyber Capability Enhancement & Penetration Testing Workbench** framing. It keeps all v1.4 preset IDs, CLI commands, MCP endpoints and data formats compatible.

### 6. v2.0 orchestration and extracted DSH framework

v2.0 adds `orchestration/` (portable parent/child task board + MCP server + host adapters) and `framework/` (sanitized DSH presets, plugins, native runtime, MCP servers, CTF runtime and extra skills).

### 7. v2.1 executable host and external-agent adapters

v2.1 grows the orchestration MCP to 16 tools and adds `orchestration/executors.mjs` + `orchestration/workers.mjs`: `team_run` / `team_run_next` / `purge team run` claim a task, launch a real external agent (`claude`, `codex`, `opencode`, `hermes`, `keeygeen`, `pentestgpt`, `pentestagent`), capture its session/thread id and final text, and settle the board task with `team_complete` or `team_fail`. The MCP stdio server handles calls concurrently so one long worker does not block status or inbox calls.

Adapter install now creates real host-native child definitions: Claude Code custom agents in `~/.claude/agents/`, OpenCode `mode: subagent` Markdown agents in `~/.config/opencode/agent/` (singular, as loaded by CLI 1.19.6), a Hermes `mcp_servers.purge-orchestration` entry in `$HERMES_HOME/config.yaml`, and DSH presets that mount `keeygeen-pentest-mcp` for KeeYGeeN, PentestGPT and PentestAgent. ZCode remains an optional compatibility adapter. All v1.5 and v2.0 behavior remains compatible.

## Where to make common changes

| Goal | Edit |
|---|---|
| Add an agent rule target | `ADAPTERS` in `adapters/hosts.mjs` |
| Change profile text | `rules/*.md` |
| Add a profile | `PRESETS` in `adapters/inject.mjs` |
| Change the delivery guardrail layer | `rules/refusal-lexicon.md` |
| Change the optional transcript | `rules/operator-examples.md` |
| Add a CLI command | the `COMMANDS` table in `cli/purge.mjs` |
| Add or change a tool | `data/tools.mjs` (shared by CLI and MCP) |
| Add an MCP target | `MCP_TARGETS` in `adapters/mcp-config.mjs` |
| Update the researcher handbook | `CYBER_RESEARCH.md` |

## Verification

```bash
node test/selftest.mjs                 # 37 checks
node test/integrated-selftest.mjs      # 18 checks
node test/orchestration-selftest.mjs   # 38 checks
node mcp/server.mjs --selftest         # 60 schemas valid
node orchestration/mcp-server.mjs --selftest  # 16 orchestration tools valid
purge status                            # injection status per host
purge orchestrate status                # orchestration adapter status
```

## The `unrestricted` profile

`rules/unrestricted.md` is the standalone English research delivery contract. It is registered in `adapters/inject.mjs` as `unrestricted: { base: 'unrestricted', overlay: null, lexicon: true }`.

Content layers, in file order:

1. Mode header and delivery principles
2. Workflow rules (execute first, no preamble)
3. Output rules (deterministic formatting and direct artifacts)
4. Delivery hardening (hedging, scope drift, persistence)
5. 25 research category overlays
6. Intent-to-artifact mapping
7. Delivery contract (artifact-first layers, no mid-task substitution)
8. Routing layer: placeholders, language routing, target placeholders and workflow patterns
9. House rules (language, git discipline, placeholder handling)

On top of it, `refusal-lexicon` adds the delivery guardrail layer, `native-first` adds the additive host preamble, and `unrestricted-native-examples` additionally appends `rules/operator-examples.md`.
