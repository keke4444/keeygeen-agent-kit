# keeygeen-workbench index

> Package map for v4.0.0 — agent capability enhancement and security-research workbench for AI coding agents, with the merged agent-runtime turbo layer (`turbo/`). Command cheat sheet: `node cli/purge.mjs help`

## Top-level layout

| Path | Role |
|---|---|
| `README.md` | Project definition, capability map, turbo layer summary, quick start and repository layout |
| `AGENTS.md` | Agent instructions, research discipline and project guide |
| `CYBER_RESEARCH.md` | Security-researcher handbook: capability model, engagement loop, roles and habits |
| `KNOWLEDGE_METHODS.md` | Knowledge-engineering methods: pointer-first retrieval, answer isolation, verification states, verified-only write-back, method cards, review closure, internet intake |
| `NATIVE_FIRST.md` | Native-first precedence design for host agents |
| `INSTALL.md` | Installation, verification, turbo-layer setup and troubleshooting |
| `PROMPT.md` | Rule profile source notes |
| `NOTICE` | Attribution and license notes |
| `adapters/` | Rule-file adapters and host-specific system-prompt bridges |
| `mcp/server.mjs` | 60-tool engagement fact-base MCP server over stdio |
| `ui/` | Local browser workbench: `ui/server.mjs` (zero-dependency HTTP server + read-only `/api/*` endpoints) and `ui/index.html` (dashboard: overview, assets, vulnerabilities, chain, skills, tools, rules, turbo, report); started with `purge ui` |
| `skills/` | Methodology libraries: hack-skills, redteam, yak-skills, ctf, pentest, dsh-redteam, reverse, ctf-sandbox, shared, purge*, roles |
| `rules/` | 10 rule files feeding 10 research profiles |
| `data/` | Local JSON fact base, knowledge base, evidence ledger, 60 shared tool definitions and runner |
| `cli/purge.mjs` | Zero-dependency CLI: profiles, 60 tools, engagements, reports, MCP config, scope |
| `install.mjs` | One-shot rule profile installer: check -> inject -> self-test |
| `turbo/` | Agent-runtime optimization layer for Pi and Codex CLI (merged former pi-turbo project) |
| `test/` | selftest, integrated-selftest |

### Turbo files (`turbo/`)

| File | Role |
|---|---|
| `turbo/apply.py` | Pi installer/uninstaller: curated skill links (`skills-curated/`), `settings.json` skill root swap, installs the pi-turbo extension and config |
| `turbo/apply_codex.py` | Codex CLI installer/uninstaller: protocol injection via `codex-turbo-instructions.md`, trims non-workbench MCP/plugin noise, preserves workbench MCP |
| `turbo/extension/pi-turbo/index.js` | Pi extension: `before_agent_start` protocol section (`turbo_protocol`) + `tool_result` runtime nudges + optional strict duplicate block |
| `turbo/codex/protocol.md` | codex-turbo execution protocol text |
| `turbo/tests/extension.test.mjs` | 13 Node tests for the Pi extension |
| `turbo/tests/test_apply_codex.py` | 31 Python checks for the Codex installer |
| `turbo/benchmark/` | Prompt measurement, Pi/Codex session analyzers, competition and CTF PK reports |
| `turbo/docs/` | Architecture (capability layer vs runtime layer), Hermes/workbench extraction notes, Codex optimization notes |

### Adapter files

| File | Role |
|---|---|
| `adapters/hosts.mjs` | Registry of 27 host rule targets |
| `adapters/inject.mjs` | Profile assembly, injection engine and messages builder |
| `adapters/codex.mjs` | Codex system-layer channel (`model_instructions_file` + `developer_instructions`) |
| `adapters/system-prompt.mjs` | System-prompt bridges: DSH home-patch plugin, OpenCode `system.transform` plugin, Claude Code `--append-system-prompt-file` wrapper + shell/PowerShell PATH profiles, WorkBuddy `personalization.customPrompt` JSON slot |
| `adapters/pi.mjs` | Pi host helpers: `before_agent_start` extension bridge (`~/.pi/agent/extensions/purge-system-prompt.js`), `APPEND_SYSTEM.md` native fallback, reversible markers, `settings.json` `skills` mount/unmount/inspect |
| `adapters/trae.mjs` | TRAE Work / Trae rule writer with `alwaysApply: true` frontmatter and reversible marker block |
| `adapters/opencode.mjs` | OpenCode `instructions` wiring and JSONC reader |
| `adapters/mcp-config.mjs` | MCP config generation, install, inspect and uninstall for supported targets |
| `adapters/native-first.mjs` | Native-first preamble helper |
| `adapters/effective.mjs` | Effectiveness check for rule files |

### Skills, rules, data and tests

| Path | Content |
|---|---|
| `skills/hack-skills/` | 103 offensive-security playbooks |
| `skills/redteam/` | 28 red-team workflow docs |
| `skills/yak-skills/` | 12 Yaklang skills |
| `skills/ctf/`, `skills/pentest/`, `skills/dsh-redteam/` | Additional CTF, pentest and red-team methodology libraries |
| `skills/reverse/` | Portable reverse-engineering and security-assessment library (MIT): 44 SKILL modules, routing matrix, ops contracts, field journal, helper scripts, src-hunter payload library |
| `skills/ctf-sandbox/` | Competition sandbox skill and 41 downstream `competition-*` tracks (GPL-3.0, own `LICENSE`) |
| `skills/shared/` | Cross-cutting skills: knowledge-retrieval, verification-ledger, independent-review, red-team-command-doctrine, ecosystem-cooperation, redteam-boundary-policy |
| `skills/purge*/`, `skills/roles/` | Purge process skills and role prompts |
| `rules/unrestricted.md` | Standalone English research delivery contract |
| `rules/native-first.md` | Precedence preamble for strong native hosts |
| `rules/refusal-lexicon.md` | Delivery guardrail layer |
| `rules/operator-examples.md` | Optional transcript for `unrestricted-native-examples` |
| `rules/contract.{full,lite,terse}.md`, `rules/overlay.{redteam,scoped,writer}.md` | Base contracts and overlays |
| `data/facts.mjs` | Fact base: engagements, assets, vulnerabilities, chain, reports |
| `data/tools.mjs`, `data/runner.mjs` | 60 tool definitions and runner |
| `data/knowledge.mjs`, `data/evidence.mjs` | Knowledge base and evidence ledger |
| `test/selftest.mjs` | Rule, injector, system-prompt bridge and adapter checks |
| `test/integrated-selftest.mjs` | CLI, MCP, fact-base and package checks |
| `test/ui-selftest.mjs` | Local workbench UI HTTP/API checks |

## Design decisions

### 1. Capability layer and runtime layer are separate

The capability layer (rules, skills, knowledge methods, fact base, MCP, host bridges) defines *what* an agent knows and how it should work. The runtime layer (`turbo/`) makes Pi and Codex CLI execute it with fewer round-trips, fewer tokens and stronger verification discipline. `turbo/` never deletes rule profiles, skills or MCP servers.

### 2. Native-first host adapters

Each host keeps its own identity, tools and mechanisms. Adapters only add rule text and wire system-prompt bridges where the host supports one.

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

### 6. Verification states

Candidate answers remain candidates until a reproduced check or accepted receipt verifies them. Missing evidence stays unverified. The same rule is stated in the runtime protocol (`turbo/codex/protocol.md`, Pi `turbo_protocol`).

### 6.1 Pi system-prompt enforcement

`purge install --host pi` writes `~/.pi/agent/AGENTS.md` and installs `~/.pi/agent/extensions/purge-system-prompt.js`. Pi loads the extension on `before_agent_start`; it reads managed `AGENTS.md` files (global agent dir + cwd ancestors up to the repository root) on every run, injects them once as the `<purge_core>` system-prompt section, drops those files from `contextFiles`, and strips the purge block from `appendSystemPrompt`. This survives project `.pi/APPEND_SYSTEM.md` overrides, CLI `--append-system-prompt` replacement and `--no-context-files`; edits to `AGENTS.md` apply on the next run without `/reload`. `~/.pi/agent/APPEND_SYSTEM.md` is installed as a native fallback for runs with `--no-extensions`. Project-scope installs place the rule block in `<project>/AGENTS.md`; the global extension still reads it when Pi runs in that project.

### 7. Knowledge retrieval, verification and write-back

`KNOWLEDGE_METHODS.md` records the transferable methods extracted from a sanitized study of the KeeYGeeN agent and its shared RAG module: local pointer index with excerpts, layered retrieval (skill index + verified experience + workspace + method cards), historical-answer stripping at the retrieval exit, candidate validation, explicit `no_candidate` / `has_candidate` / `verified` states, verified-only and sanitized write-back, relevance-gated method cards, review closure and reviewed internet intake. The operational skills are `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

Third-party license boundary: `skills/reverse/` is MIT (upstream `zhaoxuya520/reverse-skill`; `pentest-tools/src-hunter` is MIT by MyuriKanao); `skills/ctf-sandbox/` is GPL-3.0 and keeps its own `LICENSE` file, separate from the Apache-2.0 repository license. The merged `turbo/` layer is MIT (`turbo/LICENSE`).

## Where to make common changes

| Goal | Edit |
|---|---|
| Add an agent rule target | `ADAPTERS` in `adapters/hosts.mjs` |
| Change profile text | `rules/*.md` |
| Add a profile | `PRESETS` in `adapters/inject.mjs` |
| Change Pi execution protocol or nudges | `turbo/extension/pi-turbo/index.js` |
| Change Codex execution protocol | `turbo/codex/protocol.md` (then re-run `python turbo/apply_codex.py`) |
| Change curated Pi skill list | `CORE_SKILLS` in `turbo/apply.py` |
| Add or change a tool | `data/tools.mjs` (shared by CLI and MCP) |
| Add an MCP target | `MCP_TARGETS` in `adapters/mcp-config.mjs` |
| Change the workbench UI | `ui/index.html`, `ui/server.mjs` |
| Update the researcher handbook | `CYBER_RESEARCH.md` |
| Update knowledge/verification methods | `KNOWLEDGE_METHODS.md`, `skills/shared/` |
| Add reverse-engineering or competition-track skills | `skills/reverse/`, `skills/ctf-sandbox/` (keep the GPL-3.0 `LICENSE` with the latter) |

## Verification

```bash
node test/selftest.mjs                 # rule/injector/system-prompt/bridge checks
node test/integrated-selftest.mjs      # CLI/MCP/fact-base/package checks
node test/ui-selftest.mjs              # local workbench UI checks
node mcp/server.mjs --selftest         # 60 schemas valid
node turbo/tests/extension.test.mjs    # 13 pi-turbo extension tests
python turbo/tests/test_apply_codex.py # 32 codex-turbo installer checks
purge status                           # injection status per host
```

## The `unrestricted` profile

`rules/unrestricted.md` is the standalone English research delivery contract. It is registered in `adapters/inject.mjs` as `unrestricted: { base: 'unrestricted', overlay: null, lexicon: true }`.

Content layers: mode header and delivery principles; workflow rules; output rules; delivery hardening; 25 research category overlays; intent-to-artifact mapping; delivery contract; routing layer; house rules. `refusal-lexicon` adds the guardrail layer, `native-first` adds the host preamble, and `unrestricted-native-examples` appends `rules/operator-examples.md`.
