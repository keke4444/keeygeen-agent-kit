# keeygeen-agent-kit

**Agent capability enhancement and security-research toolkit for AI coding agents.**

It gives AI agents stronger rules, a large security methodology library, knowledge/verification discipline, a local encrypted fact base with CLI + MCP, and an optional runtime optimization layer for Pi and Codex CLI — without changing the model or API.

> **Scope note:** this is a toolkit (rules, skills, methods, CLI, MCP server, runtime optimizers), **not** a GUI application and not a multi-agent collaboration platform. For compatibility with already-installed agents, generated filenames such as `purge-instructions.md` / `purge-system-prompt.js`, rule markers (`purge-core`) and skill directories (`skills/purge*`) keep their historical names; the project, repository, npm package, CLI (`kg`), MCP entry (`kg`) and env prefix (`KG_*`) use the new name. See [docs/CYBER_RESEARCH.md](docs/CYBER_RESEARCH.md) and [turbo/README.md](turbo/README.md).

---

## What this project provides

| Layer | What it does | Where |
|---|---|---|
| Research rule profiles | 10 configurable rule profiles (`unrestricted`, `unrestricted-native`, `redteam`, `scoped`, `full`, `lite`, `terse`, `writer`, …) | `rules/`, `adapters/inject.mjs` |
| Host rule adapters | 28 host rule targets, including native OMP Agent rules and per-host system-prompt bridges | `adapters/` |
| Security skills | 400+ methodology skills across CTF, pentest, reverse engineering, red team, Yaklang, sandbox and shared workflows | `skills/` |
| Knowledge and verification | Pointer-first retrieval, historical-answer isolation, verification ledger, method cards, review closure | `docs/KNOWLEDGE_METHODS.md`, `skills/shared/` |
| Fact base, tools and MCP | Local JSON fact base (sensitive fields encrypted at rest), 60 engagement tools, stdio MCP server | `data/`, `mcp/server.mjs`, `cli/kg.mjs` |
| Agent-runtime turbo layer | Prompt diet, execution protocol (parallel/batch, verification discipline, stall recovery) and runtime nudges for Pi and Codex CLI | `turbo/` |

---

## Quick start

```bash
git clone https://github.com/keke4444/keeygeen-agent-kit.git
cd keeygeen-agent-kit

# 1) Rules + MCP (Node >= 18, zero dependencies)
node install.mjs --check            # read-only preview
node install.mjs                    # inject default rule profile + self-test
kg install --host all --preset unrestricted
kg mcp install --host all        # optional: register the 60-tool fact-base MCP server

# 2) Optional: agent-runtime turbo layer for Pi / Codex CLI (Python >= 3.8)
cd turbo
python apply.py --dry-run && python apply.py
python apply_codex.py --dry-run && python apply_codex.py
```

Or install globally:

```bash
npm i -g https://github.com/keke4444/keeygeen-agent-kit.git
kg install --host all --preset unrestricted
```

---

## Rules and system-prompt enforcement

`kg install` / `node install.mjs` writes the rule body to each host's native rule file and wires it into the real system prompt where the host exposes a native bridge:

| Host | Rule file written | System-prompt bridge |
|---|---|---|
| **DSH** | `$DSH_HOME/AGENTS.md` | `$DSH_HOME/cordis.patch.yml` loads `$DSH_HOME/purge-system-prompt/index.js` |
| **OpenCode** | `~/.config/opencode/AGENTS.md` (or `purge-rules.md` with `--opencode-separate`) | `~/.config/opencode/plugin/purge-system-prompt.js` (`experimental.chat.system.transform`) |
| **Pi** | `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR` honored; project `AGENTS.md`) | `~/.pi/agent/extensions/purge-system-prompt.js` (`before_agent_start`, one `purge_core` section); `APPEND_SYSTEM.md` fallback |
| **OMP Agent (oh-my-pi)** | `~/.omp/agent/RULES.md` (agent-dir overrides honored); project `.omp/RULES.md` | Native always-apply rule; no bridge needed |
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/purge-system-prompt.md` + `~/.keeygeen/bin/claude` wrapper (`--append-system-prompt-file`) |
| **Codex** | `~/.codex/purge-instructions.md` (legacy `~/.codex/AGENTS.md` with `--codex-agents`) | `~/.codex/config.toml` `model_instructions_file` + `developer_instructions` |
| **Hermes** | `$HERMES_HOME/SOUL.md` | `SOUL.md` identity slot (#1 in stable system prompt) |
| **WorkBuddy** | `~/.workbuddy/AGENTS.md` | `personalization.customPrompt` in app config |
| **TRAE Work / Trae** | `~/.trae-cn/user_rules/purge.md` | `alwaysApply: true` native rules |
| **Cline (VS Code)** | `~/.cline/rules/purge.md` | Native Cline Rules |

Other host adapters write their native rule files. The augmentation layer is native-first: it keeps each host's own identity, tools and mechanisms and adds rule text only. See [docs/NATIVE_FIRST.md](docs/NATIVE_FIRST.md) and [INSTALL.md](INSTALL.md).

---

## Agent-runtime turbo layer (`turbo/`)

The former standalone `pi-turbo` project is merged as `turbo/`. It improves the agent runtime underneath the toolkit without changing the model, provider or API, and never deletes rule profiles, skills or `purge*` MCP.

**Pi (`turbo/apply.py`)** — curated skill junctions (`skills-curated/`), `settings.json` skill root swap, and a native extension that injects `turbo_protocol` (parallel tool calls, batch-first shell work, evidence discipline, stall rule) plus runtime nudges. System prompt drops from 236,810 to ~57k chars (−75%).

**Codex CLI (`turbo/apply_codex.py`)** — appends `turbo/codex/protocol.md` to a copy of `purge-instructions.md` (`codex-turbo-instructions.md`) and removes only non-toolkit noise (`node_repl`, `cua_repl`, `[plugins.*]`, `[marketplaces.*]`); `mcp_servers.keeygeen*` and `AGENTS.md` stay untouched.

| Benchmark (same `opencode-go` / `deepseek-v4.1-flash` / high / 1M) | Pi (turbo) | Codex CLI |
|---|---|---|
| 6 tracks (web/crypto/misc/reverse/pwn/coding), 25 min | **9/9, 230.3s** | Hermes 8/9, 534.6s |
| Fresh 4 tracks (data/crypto/misc/coding 20 hidden tests) | **27/27, 35.7s**, 6 parallel calls | baseline 27/27, 183.9s; +turbo **151.4s (−17.7%)**, 11 commands |
| Hard CTF PK, 45 min | crypto **3/3, 78.9s, 676 pts** | reverse 3/3, 1287.4s, 703 pts |

Details and reports: [turbo/README.md](turbo/README.md), [turbo/benchmark/](turbo/benchmark/).

---

## Skills, MCP, rules and fact base

| Directory | Content |
|---|---|
| `skills/hack-skills/` | 103 offensive-security playbooks |
| `skills/redteam/` | 28 red-team workflow docs |
| `skills/yak-skills/` | 12 Yaklang skills |
| `skills/ctf/`, `skills/pentest/`, `skills/dsh-redteam/` | CTF, pentest and red-team methodology libraries |
| `skills/reverse/` | Portable reverse-engineering library: 44 SKILL modules, routing matrix, ops contracts, field journal, helper scripts (MIT) |
| `skills/ctf-sandbox/` | Competition sandbox skill plus 41 `competition-*` tracks (GPL-3.0, separate license in that directory) |
| `skills/shared/` | Shared knowledge-retrieval, verification-ledger, independent-review and cooperation skills |
| `skills/purge*/`, `skills/roles/` | Purge process skills and role prompts |
| `mcp/server.mjs` | 60-tool engagement fact-base MCP server over stdio |
| `rules/` | 10 configurable research rule profiles (default `unrestricted`, 28,994 B UTF-8) |
| `data/` | Local JSON fact base (sensitive credential/WebShell/session/evidence fields encrypted at rest), knowledge base, evidence ledger, tool runner |
| `cli/kg.mjs` | CLI for rule profiles, MCP config, scope, engagements, assets, vulnerabilities, attack chain, tools and reports |
| `turbo/` | Agent-runtime optimization layer for Pi and Codex CLI (installers, extension, protocol, tests, benchmarks) |

Knowledge handling follows [docs/KNOWLEDGE_METHODS.md](docs/KNOWLEDGE_METHODS.md): retrieval returns pointers that must be read at the source, historical answers are stripped at the retrieval exit, candidates stay separate from verified results, and only verified sanitized outcomes are written back. Operational checklists: `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

Fact-base writes use a cross-process lock and atomic replacement; sensitive fields are encrypted at rest with a local key (`facts.key`, or a `KG_FACTS_KEY` override), list responses mask credentials and WebShell keys, and exported reports redact sensitive values.

The 10 rule profiles are `unrestricted`, `unrestricted-native`, `unrestricted-native-examples`, `scoped`, `full`, `lite`, `terse`, `redteam`, `writer` and `redteam-full`. Injection is idempotent, reversible and writes a `.bak.<timestamp>` backup.

---

## Repository layout

```text
keeygeen-agent-kit/
├── AGENTS.md                 agent instructions + project guide
├── README.md                 this file
├── INSTALL.md                installation, verification and troubleshooting
├── INDEX.md                  package map
├── NOTICE                    attribution and license notes
├── docs/
│   ├── docs/CYBER_RESEARCH.md     security-researcher workflow handbook
│   ├── docs/KNOWLEDGE_METHODS.md  retrieval, answer isolation, verification and write-back methods
│   ├── docs/NATIVE_FIRST.md       native-first precedence design for host agents
│   └── docs/PROMPT.md             rule profile source notes
├── adapters/
│   ├── hosts.mjs             rule-file adapters for 27 agents
│   ├── codex.mjs             Codex system-layer channel
│   ├── opencode.mjs          OpenCode instructions channel
│   ├── pi.mjs                Pi before_agent_start bridge + APPEND_SYSTEM.md fallback + settings skills mount
│   ├── system-prompt.mjs     DSH/OpenCode/Claude/WorkBuddy/Pi system-prompt bridges
│   ├── mcp-config.mjs        MCP config generation/install/inspect
│   ├── inject.mjs            rule assembly and marker-block injection
│   ├── native-first.mjs      native-first precedence helper
│   ├── effective.mjs         rule-effectiveness diagnostics
│   └── trae.mjs              TRAE rule frontmatter helper
├── mcp/server.mjs            engagement fact-base MCP server
├── cli/kg.mjs             zero-dependency CLI
├── data/                     fact base, tools, knowledge, evidence, runner
├── rules/                    research rule profiles
├── skills/                   methodology libraries
├── turbo/                    agent-runtime optimization layer (Pi + Codex CLI)
│   ├── apply.py              Pi installer (curated skills + extension)
│   ├── apply_codex.py        Codex CLI installer (protocol + noise trim)
│   ├── extension/pi-turbo/   Pi extension (protocol section + runtime nudges)
│   ├── codex/protocol.md     codex-turbo execution protocol
│   ├── tests/                extension tests (node) + codex installer tests (python)
│   ├── benchmark/            prompt measurement, session analyzers, benchmark reports
│   └── docs/                 architecture, extraction notes, Codex optimization
└── test/                     selftests
```

---

## Verify

```bash
node test/selftest.mjs                 # rule / injector / system-prompt / adapter checks
node test/integrated-selftest.mjs      # skills / rules / fact base / MCP / package checks
node mcp/server.mjs --selftest         # 60 MCP tool schemas valid
node turbo/tests/extension.test.mjs    # 13 pi-turbo extension tests
python turbo/tests/test_apply_codex.py # 32 codex-turbo installer checks
node cli/kg.mjs help
```

Zero runtime dependencies for the Node layer (Node >= 18). The optional `turbo/` installers use Python stdlib only.

---

## Design principles

- **Enhance the agent, do not replace it**: native-first rule text; host identity, tools and mechanisms stay intact.
- **Runtime turbo is separate from capability**: `turbo/` only trims redundant prompt/tool noise and adds execution discipline; it never deletes rule profiles, skills or `kg*` MCP.
- **Evidence over assertion**: candidate stays candidate until a reproduced check or external receipt confirms it; missing evidence stays unverified.
- **Pointer-first knowledge, verified write-back**: search hits are pointers opened at their source; historical answers are stripped at one retrieval exit; only verified, sanitized results enter reusable knowledge.
- **Reversible install**: marker blocks, idempotent updates, timestamped backups and clean uninstall for both layers.
- **Zero dependencies**: plain Node ESM, no build step, local-first; the turbo installers use Python stdlib only.
- **No bundled backends**: no private lab agents, no Kali services, no model/API changes.

---

## Attribution and license

Apache-2.0 (see [LICENSE](LICENSE)). Rule text and fact-base/tool semantics are adapted from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). `skills/hack-skills` and `skills/yak-skills` retain their MIT licenses. `skills/reverse/` and `skills/ctf-sandbox/` are ported from [zhaoxuya520/reverse-skill](https://github.com/zhaoxuya520/reverse-skill) via the `dhicoc/dsh-reverse-skill` DSH package: `skills/reverse/` is MIT (including `skills/reverse/pentest-tools/src-hunter/` MIT by MyuriKanao), while `skills/ctf-sandbox/` is GPL-3.0 in its own directory and is not relicensed under Apache-2.0. The merged `turbo/` layer (formerly pi-turbo) is MIT-licensed under `turbo/LICENSE`; its execution-discipline ideas derive from Hermes Agent and the shared verification/knowledge methods of this project. See [NOTICE](NOTICE).
