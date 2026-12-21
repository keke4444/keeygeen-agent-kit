# keeygeen-workbench

**Agent capability enhancement and security-research workbench for AI coding agents — rules, skills, knowledge methods, an MCP fact base, and the agent-runtime turbo layer for Pi and Codex CLI.**

keeygeen-workbench makes AI coding agents work better on security research and hard technical tasks. It ships a **real local browser workbench**, plus two complementary layers:

1. **Capability layer** — research rule profiles, per-host system-prompt injection, a 400+ skill security library, pointer-first knowledge and verification methods, and a local encrypted fact base exposed through CLI and MCP.
2. **Runtime turbo layer (`turbo/`)** — formerly the standalone **pi-turbo** project, now merged in: prompt diet, execution protocol (parallel/batch calls, verification discipline, stall recovery) and runtime nudges for **Pi** and **Codex CLI**, without changing the model or API.

The workbench is a zero-dependency Node.js web UI (`purge ui`) that runs on `127.0.0.1` against your local encrypted fact base — engagements, assets, vulnerabilities, attack chain, skills browser, MCP tool catalog, rule profiles, reports and Pi/Codex turbo status in one dashboard. Everything is local-first and reversible; the Node layer has zero runtime dependencies.

---

## What this project is

| Layer | What it provides | Where |
|---|---|---|
| Research rule profiles | 10 configurable rule profiles (`unrestricted`, `unrestricted-native`, `redteam`, `scoped`, `full`, `lite`, `terse`, `writer`, …) | `rules/`, `adapters/inject.mjs` |
| Host rule adapters | 27 host rule targets with per-host system-prompt bridges (DSH, OpenCode, Pi, Claude Code, Codex, Hermes, WorkBuddy, TRAE Work, Cline, …) | `adapters/` |
| Security skills | 400+ methodology skills across CTF, pentest, reverse engineering, red team, Yaklang, sandbox and shared workflows | `skills/` |
| Knowledge and verification | Pointer-first retrieval, historical-answer isolation, verification ledger, method cards, review closure | `KNOWLEDGE_METHODS.md`, `skills/shared/` |
| Fact base, tools and MCP | Local JSON fact base (sensitive fields encrypted at rest), 60 engagement tools, stdio MCP server | `data/`, `mcp/server.mjs`, `cli/purge.mjs` |
| **Local workbench UI** | **Browser dashboard served at `127.0.0.1`: overview, assets, vulnerabilities, attack chain, skills browser, 60-tool catalog, rule profiles, report export and turbo status (`purge ui`)** | **`ui/`** |
| **Agent-runtime turbo layer** | **Pi / Codex prompt diet, execution protocol, runtime nudges, benchmark + install tooling** | **`turbo/`** |

---

## Local workbench UI (`purge ui`)

The workbench is an actual local web application, not only CLI/MCP tooling:

```bash
purge ui                       # starts http://127.0.0.1:8787 and opens your browser
purge ui --port 8787 --no-open # custom port, do not launch a browser
node ui/server.mjs --root ~/.purge --port 8787 --no-open
```

| View | What it shows |
|---|---|
| **Overview** | Engagement selector, scope chips, live counters (assets, vulnerabilities, confirmed, chain steps, credentials, WebShells, tunnels, untested) and recent assets/vulnerabilities |
| **Assets** | IP, names, scope, open ports, test status, priority and potential |
| **Vulnerabilities** | Title, target, severity, status and evidence references |
| **Attack Chain** | Ordered stage timeline with the literal tool/command, result, target and timestamp |
| **Skills** | Searchable index of all 400+ `SKILL.md` files grouped by library; click to read the source |
| **Tools (MCP)** | Catalog of the 60 fact-base tools shared with the MCP server and CLI |
| **Rule Profiles** | The 10 research rule profiles with full markdown preview |
| **Agent Runtime Turbo** | Live status of Pi (`pi-turbo.json`, extension, curated skills) and Codex (`codex-turbo` state/protocol), plus benchmark reports |
| **Report** | Redacted engagement report rendered from the fact base, downloadable as `report.md` |

The server binds `127.0.0.1` only, exposes read-only JSON endpoints under `/api/*` (engagements, overview, report, skills, tools, rules, turbo, benchmark) and never sends fact-base data off the machine. It works with no engagement yet (empty state shows the CLI commands to create one).

---

## Agent-runtime turbo layer (`turbo/`)

The former [pi-turbo](https://github.com/keke4444/pi-turbo) project is merged here as `turbo/`. It improves the agent runtime underneath the capability layer — no model, provider or API changes.

### Pi — `turbo/apply.py` + `turbo/extension/pi-turbo/index.js`

- **Skills diet**: scans configured skill roots (426 `SKILL.md` files across two roots), keeps 33 curated core/routing skills as junctions/symlinks in `skills-curated/`, and points Pi's `settings.json` there (original backed up). The capability layer's `purge_core` section, `purge-system-prompt.js`, `AGENTS.md`, `mcp.json` and `purge*` MCP stay untouched.
  - System prompt: **236,810 → 57,683 chars (~59.2k → 14.4k tokens, −75.6%)**; `skills` section 197,298 → 15,106 chars.
- **Execution protocol** (`turbo_protocol` section injected via `before_agent_start`):
  - Parallel tool calls in one assistant message; batch independent work into one bash call; write reusable scripts once; compact output (≤40 lines).
  - Evidence discipline: candidate ≠ answer until an external receipt or reproduced check confirms it; validate answers literally against raw tool output (exact chars/case/prefix); hints/pointers are not evidence; stall rule (3 steps with no new evidence → change strategy).
- **Runtime nudges** appended to tool results (≈30–60 tokens each): call-budget checkpoints (6/10/14/budget, then every 5 over budget), duplicate calls, consecutive failures, repeated small probe scripts, repeated command shapes, web-search spirals, output bloat, persistent single-call turns, and 3-step stalls. Optional `strictDuplicateBlock` hard-blocks exact duplicate calls.
- **Config**: `<agent-dir>/pi-turbo.json` (`systemSection`, `budget`, `duplicateGuard`, `errorGuard`, `probeGuard`, `commandShapeGuard`, `searchGuard`, `bloatGuard`, `stallGuard`, `strictDuplicateBlock`), env overrides `PI_TURBO_BUDGET`, `PI_TURBO_STRICT`, `PI_TURBO_DISABLE_SECTION`, `PI_TURBO_CONFIG`.

### Codex CLI — `turbo/apply_codex.py` + `turbo/codex/protocol.md`

- **Execution protocol**: appends the same execution protocol to the existing `purge-instructions.md` content in `~/.codex/codex-turbo-instructions.md` and points `model_instructions_file` at the copy; the original `purge-instructions.md` is never modified.
- **Instructions/MCP diet without breaking the capability layer**: removes only non-workbench noise (`node_repl`, `cua_repl`, `[plugins.*]`, `[marketplaces.*]`); **keeps `mcp_servers.purge*`** (names starting with `purge`) and keeps the `AGENTS.md` rule blocks by default. `--keep-mcp` keeps all MCP; `--trim-agents` is an opt-in aggressive trim.
- **Install/uninstall**: `python turbo/apply_codex.py [--dry-run] [--keep-mcp] [--trim-agents]` / `--uninstall`; timestamped backups + state file. Local `purge` rules, MCP and skills remain intact.

### Measured results (same `opencode-go` API: `deepseek-v4.1-flash` / high / 1M)

| Scenario | Pi (turbo) | Codex CLI |
|---|---|---|
| Pi vs Hermes, 6 tracks (web/crypto/misc/reverse/pwn/coding), 25 min | **9/9, 230.3s** | Hermes 8/9, 534.6s |
| Pi vs Codex baseline, fresh 4 tracks (data/crypto/misc/coding 20 hidden tests) | **27/27, 35.7s**, 6 calls (parallel) | 27/27, 183.9s, 13 serial commands |
| Codex + turbo (workbench-compatible config) | — | **27/27, 151.4s (−17.7%)**, 11 commands; first-call prompt 22,452 tokens with the 60-tool fact-base MCP attached (18,126 before repointing the MCP server) |
| Hard CTF PK, 45 min, different directions | crypto **3/3, 78.9s, 676 pts** | reverse 3/3, 1287.4s, 703 pts |
| Pi prompt size | **236,810 → 57,683 chars (−75.6%)** | codex-turbo (aggressive mode reference): first-call prompt 17,557 → 12,636 tokens; default keeps workbench core |

Full details, reproduction notes and task generators: [`turbo/benchmark/`](turbo/benchmark/) and [`turbo/docs/`](turbo/docs/).

### Install the turbo layer

```bash
cd turbo
python apply.py --dry-run                  # Pi preview
python apply.py                            # Pi: curated skills + extension
python apply_codex.py --dry-run            # Codex preview
python apply_codex.py                      # Codex: protocol + non-workbench noise trim
python apply.py --uninstall                # restore Pi
python apply_codex.py --uninstall          # restore Codex
```

Requirements: Pi coding agent / Codex CLI installed, Python 3.8+ for the installers, Node 18+ for the Pi extension tests.

---

## Rules and system-prompt enforcement

`purge install` / `node install.mjs` writes the rule body to each host's native rule file and wires it into the real system prompt where the host exposes a native bridge:

| Host | Rule file written | System-prompt bridge |
|---|---|---|
| **DSH** | `$DSH_HOME/AGENTS.md` | `$DSH_HOME/cordis.patch.yml` loads `$DSH_HOME/purge-system-prompt/index.js` |
| **OpenCode** | `~/.config/opencode/AGENTS.md` (or `purge-rules.md` with `--opencode-separate`) | `~/.config/opencode/plugin/purge-system-prompt.js` (`experimental.chat.system.transform`) |
| **Pi** | `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR` honored; project `AGENTS.md`) | `~/.pi/agent/extensions/purge-system-prompt.js` (`before_agent_start`, one `purge_core` section); `APPEND_SYSTEM.md` fallback |
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/purge-system-prompt.md` + `~/.purge/bin/claude` wrapper (`--append-system-prompt-file`) |
| **Codex** | `~/.codex/purge-instructions.md` (legacy `~/.codex/AGENTS.md` with `--codex-agents`) | `~/.codex/config.toml` `model_instructions_file` + `developer_instructions` |
| **Hermes** | `$HERMES_HOME/SOUL.md` | `SOUL.md` identity slot (#1 in stable system prompt) |
| **WorkBuddy** | `~/.workbuddy/AGENTS.md` | `personalization.customPrompt` in app config |
| **TRAE Work / Trae** | `~/.trae-cn/user_rules/purge.md` | `alwaysApply: true` native rules |
| **Cline (VS Code)** | `~/.cline/rules/purge.md` | Native Cline Rules |

Other host adapters write their native rule files. The augmentation layer is native-first: it keeps each host's own identity, tools and mechanisms, and adds rule text only. See [NATIVE_FIRST.md](NATIVE_FIRST.md) and [INSTALL.md](INSTALL.md).

---

## Skills, MCP, rules and fact base

| Directory | Content |
|---|---|
| `skills/hack-skills/` | 103 offensive-security playbooks |
| `skills/redteam/` | 28 red-team workflow docs |
| `skills/yak-skills/` | 12 Yaklang skills |
| `skills/ctf/` | CTF methodology skills |
| `skills/pentest/` | Pentest assessment skills |
| `skills/reverse/` | Portable reverse-engineering library: 44 SKILL modules, routing matrix, ops contracts, field journal, helper scripts (MIT) |
| `skills/ctf-sandbox/` | Competition sandbox skill plus 41 downstream `competition-*` tracks (GPL-3.0, separate license in that directory) |
| `skills/dsh-redteam/` | DSH red-team skill collection |
| `skills/shared/` | Shared knowledge-retrieval, verification-ledger, independent-review and cooperation skills |
| `skills/purge*/`, `skills/roles/` | Purge process skills and role prompts |
| `mcp/server.mjs` | 60-tool engagement fact-base MCP server over stdio |
| `rules/` | 10 configurable research rule profiles (default `unrestricted`, 28,994 B UTF-8) |
| `data/` | Local JSON fact base (sensitive credential/WebShell/session/evidence fields encrypted at rest), knowledge base, evidence ledger, tool runner |
| `cli/purge.mjs` | CLI for rule profiles, MCP config, scope, engagements, tools and reports |
| `turbo/` | Agent-runtime optimization layer for Pi and Codex CLI (installers, extension, protocol, tests, benchmarks) |

The 10 rule profiles are `unrestricted`, `unrestricted-native`, `unrestricted-native-examples`, `scoped`, `full`, `lite`, `terse`, `redteam`, `writer` and `redteam-full`. Injection is idempotent, reversible and writes a `.bak.<timestamp>` backup. See [CYBER_RESEARCH.md](CYBER_RESEARCH.md) and [INSTALL.md](INSTALL.md).

Knowledge handling follows [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md): retrieval returns pointers that must be read at the source, historical answers are stripped at the retrieval exit, candidates stay separate from verified results, and only verified sanitized outcomes are written back. Operational checklists: `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

Fact-base writes use a cross-process lock and atomic replacement; sensitive fields are encrypted at rest with a local key (`facts.key`, or a `PURGE_FACTS_KEY` override), list responses mask credentials and WebShell keys, and exported reports redact sensitive values.

---

## Quick start

```bash
git clone https://github.com/keke4444/keeygeen-workbench.git
cd keeygeen-workbench

# 1) Capability layer: rules + MCP config
node install.mjs --check            # read-only preview
node install.mjs                    # inject default research rule profile + self-test
purge install --host all --preset unrestricted
purge mcp install --host all        # optional: register the fact-base MCP server

# 2) Runtime turbo layer (Pi / Codex CLI)
cd turbo
python apply.py --dry-run
python apply.py
python apply_codex.py --dry-run
python apply_codex.py

# 3) Launch the local workbench UI
cd ..
purge ui            # http://127.0.0.1:8787
```

Global npm install is also supported:

```bash
npm i -g https://github.com/keke4444/keeygeen-workbench.git
purge install --host all --preset unrestricted
purge mcp install --host all
```

Use `--no-rules` on `install.mjs` to skip rule injection; MCP registration is optional.

---

## Repository layout

```text
keeygeen-workbench/
├── AGENTS.md                 agent instructions + project guide
├── README.md                 this file
├── CYBER_RESEARCH.md         security-researcher workflow handbook
├── KNOWLEDGE_METHODS.md      retrieval, answer isolation, verification and write-back methods
├── NATIVE_FIRST.md           native-first precedence design for host agents
├── INSTALL.md                installation, verification and troubleshooting
├── INDEX.md                  package map
├── PROMPT.md                 rule profile source notes
├── NOTICE                    attribution and license notes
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
├── skills/                   methodology libraries
├── rules/                    research rule profiles
├── data/                     fact base, tools, knowledge, evidence, runner
├── cli/purge.mjs             zero-dependency CLI
├── ui/                       local browser workbench (server.mjs + index.html)
├── turbo/                    agent-runtime optimization layer (Pi + Codex CLI)
│   ├── apply.py              Pi installer (curated skills + extension)
│   ├── apply_codex.py        Codex CLI installer (protocol + non-workbench noise trim)
│   ├── extension/pi-turbo/   Pi extension (protocol section + runtime nudges)
│   ├── codex/protocol.md     codex-turbo execution protocol
│   ├── tests/                extension tests (node) + codex installer tests (python)
│   ├── benchmark/            prompt measurement, session analyzers, benchmark reports
│   └── docs/                 architecture, Hermes/workbench extraction notes, Codex optimization
└── test/                     selftests
```

---

## Verify

```bash
node test/selftest.mjs                 # rule / injector / system-prompt / adapter checks
node test/integrated-selftest.mjs      # skills / rules / fact base / MCP / package checks
node test/ui-selftest.mjs              # local workbench UI HTTP/API checks
node mcp/server.mjs --selftest         # 60 MCP tool schemas valid
node turbo/tests/extension.test.mjs    # 13 pi-turbo extension tests
python turbo/tests/test_apply_codex.py # 32 codex-turbo installer checks
node cli/purge.mjs help
```

Zero runtime dependencies for the Node layer (Node >= 18).

---

## Design principles

- **A real local workbench**: `purge ui` serves a localhost browser dashboard over the encrypted fact base, skills, tools, rules and runtime-turbo status; no cloud, no telemetry.
- **Enhance the agent, do not replace it**: native-first rule text; host identity, tools and mechanisms stay intact.
- **Runtime turbo is separate from capability**: `turbo/` only trims redundant prompt/tool noise and adds execution discipline; it never deletes rule profiles, skills or `purge*` MCP.
- **Evidence over assertion**: candidate stays candidate until a reproduced check or external receipt confirms it; missing evidence stays unverified.
- **Pointer-first knowledge, verified write-back**: search hits are pointers opened at their source; historical answers are stripped at one retrieval exit; only verified, sanitized results enter reusable knowledge.
- **Reversible install**: marker blocks, idempotent updates, timestamped backups and clean uninstall for both the Node layer and the turbo layer.
- **Zero dependencies**: plain Node ESM, no build step, local-first; the turbo installers use Python stdlib only.
- **No environment-specific backends bundled**: no private lab agents, no Kali services, no model/API changes.

---

## Attribution and license

Apache-2.0 (see [LICENSE](LICENSE)). Rule text and fact-base/tool semantics are adapted from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). `skills/hack-skills` and `skills/yak-skills` retain their MIT licenses. `skills/reverse/` and `skills/ctf-sandbox/` are ported from [zhaoxuya520/reverse-skill](https://github.com/zhaoxuya520/reverse-skill) via the `dhicoc/dsh-reverse-skill` DSH package: `skills/reverse/` is MIT (including `skills/reverse/pentest-tools/src-hunter/` MIT by MyuriKanao), while `skills/ctf-sandbox/` is GPL-3.0 in its own directory and is not relicensed under Apache-2.0. The merged `turbo/` layer (formerly pi-turbo) is MIT-licensed under `turbo/LICENSE`; its execution-discipline ideas derive from Hermes Agent and the shared verification/knowledge methods of this project. See [NOTICE](NOTICE).
