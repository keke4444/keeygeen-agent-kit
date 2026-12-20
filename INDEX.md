# keeygeen-workbench index

> Package map for v3.4.1 - portable multi-agent orchestration and security-research methodology for AI coding agents. Command cheat sheet: `node cli/purge.mjs help`

## Top-level layout

| Path | Role |
|---|---|
| `README.md` | Project definition, method overview, host adapter matrix, quick start and repository layout |
| `AGENTS.md` | Orchestration method taught to AI agents plus host-adapter instructions and project guide |
| `ORCHESTRATION.md` | Parent/child protocol, 16 MCP tools, host-native methods, 5 portable executors, runnable examples |
| `CYBER_RESEARCH.md` | Security-researcher handbook: capability model, engagement loop, roles and habits |
| `KNOWLEDGE_METHODS.md` | Sanitized knowledge-engineering methods: pointer-first RAG index, answer isolation, verification states, verified-only write-back, method cards, review closure, internet intake |
| `INSTALL.md` | Installation, verification, MCP setup and troubleshooting |
| `NOTICE` | Attribution and license notes |
| `orchestration/` | `TeamRuntime`, crash-safe JSON board, protocol, concurrent MCP server, host adapters, executors, workers, rule template |
| `adapters/` | Host rule adapters and dedicated host-specific assets |
| `adapters/dsh/` | DSH-specific presets (`purge-ctf`, `purge-pentest`), 17 plugins, native runtime reference, shared skills, host patch reference, upstream notice/license |
| `mcp/server.mjs` | 60-tool engagement fact-base MCP server over stdio |
| `skills/` | Methodology libraries: hack-skills, redteam, yak-skills, ctf, pentest, dsh-redteam, shared, purge*, roles |
| `rules/` | 10 rule files feeding 10 research profiles |
| `data/` | Local JSON fact base, knowledge base, evidence ledger, 60 shared tool definitions and runner |
| `cli/purge.mjs` | Zero-dependency CLI: profiles, orchestrate/team, 60 tools, engagements, reports, MCP config |
| `install.mjs` | One-shot rule profile installer: check -> inject -> self-test |
| `test/` | selftest, integrated-selftest, orchestration-selftest |

### Orchestration files

| File | Role |
|---|---|
| `orchestration/protocol.mjs` | Statuses, executors, presets, result signals, output guard, redaction |
| `orchestration/store.mjs` | Locked atomic JSON board under `<PURGE_ROOT>/orchestration/state.json` |
| `orchestration/runtime.mjs` | Team lifecycle, dispatch, claim, heartbeat, complete/fail, inbox, messages, review, cancel, finalize |
| `orchestration/mcp-server.mjs` | 16 `team_*` MCP tools, concurrent request handling |
| `orchestration/adapters.mjs` | Host adapter registry, rule rendering, host-native setup, manifest/status/uninstall |
| `orchestration/executors.mjs` | Claude Code, Codex, OpenCode, Hermes and Pi invocation builders and output parsers |
| `orchestration/workers.mjs` | Claim -> launch external executor -> settle board task |
| `orchestration/RULES.md` | Shared orchestration rule template rendered per host |

### Adapter files

| File | Role |
|---|---|
| `adapters/hosts.mjs` | Registry of 27 host rule targets |
| `adapters/inject.mjs` | Profile assembly, injection engine and messages builder |
| `adapters/codex.mjs` | Codex system-layer channel (`model_instructions_file` + `developer_instructions`) |
| `adapters/system-prompt.mjs` | System-prompt bridges: DSH home-patch plugin, OpenCode `system.transform` plugin, Claude Code `--append-system-prompt-file` wrapper + shell/PowerShell PATH profiles, WorkBuddy `personalization.customPrompt` JSON slot |
| `adapters/pi.mjs` | Pi host helpers: `before_agent_start` extension bridge (`~/.pi/agent/extensions/purge-system-prompt.js`) that injects one `<purge_core>` system-prompt section from managed `AGENTS.md` and removes duplicate context/append copies, `APPEND_SYSTEM.md` native fallback, reversible markers, `settings.json` `skills` mount/unmount/inspect |
| `adapters/trae.mjs` | TRAE Work / Trae rule writer with `alwaysApply: true` frontmatter and reversible marker block |
| `adapters/opencode.mjs` | OpenCode `instructions` wiring and JSONC reader |
| `adapters/mcp-config.mjs` | MCP config generation, install, inspect and uninstall for 11 targets (including Pi `~/.pi/agent/mcp.json`) |
| `adapters/native-first.mjs` | Native-first preamble helper |
| `adapters/effective.mjs` | Effectiveness check for rule files |
| `adapters/dsh/` | DSH adapter: presets, plugins, runtime, shared, reference, README, upstream license |

### Skills, rules, data and tests

| Path | Content |
|---|---|
| `skills/hack-skills/` | 103 offensive-security playbooks |
| `skills/redteam/` | 28 red-team workflow docs |
| `skills/yak-skills/` | 12 Yaklang skills |
| `skills/ctf/`, `skills/pentest/`, `skills/dsh-redteam/` | Additional CTF, pentest and red-team methodology libraries |
| `skills/reverse/` | Portable reverse-engineering and security-assessment library (MIT): 44 SKILL modules, routing matrix, ops contracts, field journal, helper scripts, src-hunter payload library |
| `skills/ctf-sandbox/` | Competition sandbox orchestrator and 41 downstream `competition-*` tracks (GPL-3.0, own `LICENSE`) |
| `skills/shared/` | Cross-cutting skills: knowledge-retrieval, verification-ledger, independent-review, red-team-command-doctrine, ecosystem-cooperation, redteam-boundary-policy |
| `skills/purge*/`, `skills/roles/` | Purge process skills and 6 role prompts |
| `rules/unrestricted.md` | Standalone English research delivery contract |
| `rules/native-first.md` | Precedence preamble for strong native hosts |
| `rules/refusal-lexicon.md` | Delivery guardrail layer |
| `rules/operator-examples.md` | Optional transcript for `unrestricted-native-examples` |
| `rules/contract.{full,lite,terse}.md`, `rules/overlay.{redteam,scoped,writer}.md` | Base contracts and overlays |
| `data/facts.mjs` | Fact base: engagements, assets, vulnerabilities, chain, reports |
| `data/tools.mjs`, `data/runner.mjs` | 60 tool definitions and runner |
| `data/knowledge.mjs`, `data/evidence.mjs` | Knowledge base and evidence ledger |
| `test/selftest.mjs` | 39 rule, injector and system-prompt bridge checks |
| `test/integrated-selftest.mjs` | 18 merged CLI/MCP/fact-base/package checks |
| `test/orchestration-selftest.mjs` | 36 orchestration/task-board/executor/worker/adapter checks |

## Design decisions

### 1. Same method, host-specific execution

The task board, evidence contract and review gate live in `orchestration/` and are shared. Child creation is always the host's own mechanism:

- DSH: `subagent` / `subagent_fork` / `workflow` / `ralph`;
- Claude Code: Task/Agent and `~/.claude/agents/*.md`;
- OpenCode: task/subagent tool and `~/.config/opencode/agent/*.md` (`mode: subagent`);
- Codex: `codex exec` / `codex exec fork`;
- Pi: `pi --mode json` / `--fork <session>` workers through the portable board, with rule + `before_agent_start` extension + MCP + `settings.json` skills mount;
- Hermes: `delegate_task` and `hermes chat --query-file - -Q` (prompt on stdin).

### 2. No top-level framework and no lab-specific agents

DSH-specific reference assets live in `adapters/dsh/`; generic skills live in `skills/`; MCP servers live in `mcp/` or `orchestration/`. Kali-specific external agents, bridges and CTF runtimes are not bundled. Other environments do not need them.

### 3. Research profiles decoupled from hosts

`rules/*.md` is plain markdown with no host markers. Injection wraps the assembled profile in a marker block:

```text
<!-- purge-core:begin -->
(rule body)
<!-- purge-core:end -->
```

Adding a new agent rule target = one entry in `ADAPTERS` in `adapters/hosts.mjs`.

### 4. Injection guarantees

| Guarantee | How |
|---|---|
| Idempotent | marker block is replaced, never stacked; orphan begin markers are removed |
| Reversible | uninstall strips only the block; user content and spacing are preserved |
| Recoverable | `.bak.<timestamp>` backup before any write |

### 5. Dedicated Codex and OpenCode channels

- Codex user scope uses `model_instructions_file` + `developer_instructions` in `~/.codex/config.toml`; legacy AGENTS.md blocks are stripped.
- OpenCode `--opencode-separate` writes `~/.config/opencode/purge-rules.md` and registers it in `opencode.json` instructions.

### 6. Result evidence and finalize gate

- `verified_success` / `verified_negative` require evidence, hashed artifacts, a negative branch or platform receipt.
- Missing evidence produces `accepted` (unverified).
- `team_finalize` blocks while queued, running, awaiting_review, needs_rework or failed tasks remain.

### 6.1 Pi system-prompt enforcement

`purge install --host pi` writes `~/.pi/agent/AGENTS.md` and installs `~/.pi/agent/extensions/purge-system-prompt.js`. Pi loads the extension on `before_agent_start`; it reads managed `AGENTS.md` files (global agent dir + cwd ancestors up to the repository root) on every run, injects them once as the `<purge_core>` system-prompt section, drops those files from `contextFiles`, and strips the purge block from `appendSystemPrompt`. This survives project `.pi/APPEND_SYSTEM.md` overrides, CLI `--append-system-prompt` replacement and `--no-context-files`; edits to `AGENTS.md` apply on the next run without `/reload`. `~/.pi/agent/APPEND_SYSTEM.md` is installed as a native fallback for runs with `--no-extensions`; it is the only case that still depends on append-file discovery. Project-scope installs place the rule block in `<project>/AGENTS.md`; the global extension still reads it when Pi runs in that project.

### 7. Knowledge retrieval, verification and write-back

`KNOWLEDGE_METHODS.md` records the transferable methods extracted from a sanitized study of the KeeYGeeN agent and its shared RAG module: local pointer index with excerpts, layered retrieval (skill index + verified experience + workspace + method cards), historical-answer stripping at the retrieval exit, candidate validation, explicit `no_candidate` / `has_candidate` / `verified` states, verified-only and sanitized write-back, relevance-gated method cards, review closure and reviewed internet intake. The operational skills are `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

Third-party license boundary: `skills/reverse/` is MIT (upstream `zhaoxuya520/reverse-skill`; `pentest-tools/src-hunter` is MIT by MyuriKanao); `skills/ctf-sandbox/` is GPL-3.0 and keeps its own `LICENSE` file, separate from the Apache-2.0 repository license.

## Where to make common changes

| Goal | Edit |
|---|---|
| Add an agent rule target | `ADAPTERS` in `adapters/hosts.mjs` |
| Change profile text | `rules/*.md` |
| Add a profile | `PRESETS` in `adapters/inject.mjs` |
| Change the orchestration rule block | `orchestration/RULES.md` |
| Change host-specific orchestration methods | `HOST_ADAPTERS` / `ROLE_AGENTS` in `orchestration/adapters.mjs` |
| Change DSH presets | `adapters/dsh/presets/purge-{ctf,pentest}/` |
| Change external CLI invocation | `orchestration/executors.mjs` |
| Add or change a tool | `data/tools.mjs` (shared by CLI and MCP) |
| Add an MCP target | `MCP_TARGETS` in `adapters/mcp-config.mjs` |
| Update the researcher handbook | `CYBER_RESEARCH.md` |
| Update knowledge/verification methods | `KNOWLEDGE_METHODS.md`, `skills/shared/` |
| Add reverse-engineering or competition-track skills | `skills/reverse/`, `skills/ctf-sandbox/` (keep the GPL-3.0 `LICENSE` with the latter) |

## Verification

```bash
node test/selftest.mjs                 # 39 checks
node test/integrated-selftest.mjs      # 18 checks
node test/orchestration-selftest.mjs   # 36 checks
node mcp/server.mjs --selftest         # 60 schemas valid
node orchestration/mcp-server.mjs --selftest  # 16 orchestration tools valid
purge status                           # injection status per host
purge orchestrate status               # orchestration adapter status
purge orchestrate doctor               # detect claude/codex/opencode/hermes/pi binaries
```

## The `unrestricted` profile

`rules/unrestricted.md` is the standalone English research delivery contract. It is registered in `adapters/inject.mjs` as `unrestricted: { base: 'unrestricted', overlay: null, lexicon: true }`.

Content layers: mode header and delivery principles; workflow rules; output rules; delivery hardening; 25 research category overlays; intent-to-artifact mapping; delivery contract; routing layer; house rules. `refusal-lexicon` adds the guardrail layer, `native-first` adds the host preamble, and `unrestricted-native-examples` appends `rules/operator-examples.md`.
