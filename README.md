# purge-core2

**English**

> **Cyber Capability Enhancement & Penetration Testing Workbench for Security Researchers**
>
> A local-first toolkit that brings structured security methodology, configurable research rule profiles, a portable **parent/child multi-agent orchestration runtime**, extracted DSH presets, a 60-tool engagement fact base, 147+ methodology references and MCP servers into the AI coding agents security researchers already use.

Version **2.1.0** adds executable host-specific subagent and external-agent adapters on top of the v2.0 multi-agent orchestration layer, while keeping all v1.5 rule IDs, CLI commands, fact-base formats, MCP endpoints and v2.0 orchestration formats compatible:

- **Portable team board** — root coordinator, task contracts, fresh/fork workers, `dependsOn`, capacity/depth limits, parent inbox, child inbox, review/rework and finalize gates.
- **Real external agent executors** — `team_run` / `purge team run <taskId>` launches Claude Code (`claude -p --output-format stream-json`), Codex (`codex exec --json`, `codex exec fork`), OpenCode (`opencode run --format json --auto`), Hermes (`hermes chat -q ... -Q`, session id from stderr), KeeYGeeN (HTTP `/api/chat`), PentestGPT and PentestAgent (CLI wrappers or HTTP runner `:8085`), then settles the board task automatically.
- **16-tool orchestration MCP** — `team_*` tools with concurrent request handling, available to Claude Code, Codex, OpenCode, DSH and any MCP host; Hermes now also receives a native `mcp_servers` entry in `$HERMES_HOME/config.yaml`.
- **Host-native child setup** — DSH presets with `subagent` / `subagent_fork` / `workflow` / `ralph`, Claude Code custom agents in `~/.claude/agents/`, OpenCode subagent Markdown agents in `~/.config/opencode/agent/` (the directory loaded by OpenCode CLI 1.19.6), Hermes `delegate_task` rules, Codex `codex exec` workers.
- **DSH native backends restored** — the `keeygeen-pentest` preset mounts `mcp-keeygeen-pentest` for KeeYGeeN, PentestGPT and PentestAgent through the host bridge, alongside direct CLI/HTTP executors.
- **Reference framework extraction** — DSH plugins, native runtime, MCP servers, CTF runtime source and additional methodology under `framework/`, sanitized of secrets and user data.

Built for security researchers, penetration testers, red-team operators, AppSec engineers, CTF players and blue-team analysts working in authorized labs, assessments, engagements and research environments.

---

## Why security researchers use it

| Need | What purge-core2 provides |
|---|---|
| Consistent research output from AI agents | 10 configurable rule profiles injected into the agent rule file it already reads |
| Repeatable engagement workflow | Recon → assess → vulnerability research → validation → lateral movement → evidence → report |
| A durable engagement memory | Local JSON fact base for assets, findings, credentials, footholds, evidence, attack steps and reports |
| Fast access to methodology | 147 security methodology documents covering web, cloud, AD, mobile, binary, network and AI/ML security |
| One toolchain across agents | Shared 60-tool implementation exposed through both CLI and MCP |
| Parallel research without lost handoffs | Parent/child task board with inbox events, dependency gates, review/rework and verified result envelopes |
| Low-friction installation | Zero dependencies, Node ≥ 18, reversible rule injection with backups |

The toolkit records and organizes research work; it does not replace external scanners or execute attacks by itself. Use the rule profiles and methodology library only in environments where you are responsible for the testing or research activity.

---

## Install

### 1. Quickest: install the agent rule profiles

```bash
git clone https://github.com/keke4444/purge-core2.git
cd purge-core2
node install.mjs
```

The installer checks the environment, detects installed agents, injects the default research rule profile and runs the rule self-test.

Preview changes first without writing anything:

```bash
node install.mjs --check
```

Common flags:

```bash
node install.mjs --preset unrestricted-native   # choose a research profile
node install.mjs --host claude,codex            # target selected agents only
node install.mjs --uninstall                    # strip the injected block
```

### 2. Global npm install

```bash
npm i -g https://github.com/keke4444/purge-core2.git
purge install --host all                # inject the research rule profile
purge mcp install --host all            # optional: register the 60-tool MCP server
purge orchestrate install --host dsh,opencode,zcode,codex,claude,hermes --preset both
```

Commands installed with the package:

| Command | Purpose |
|---|---|
| `purge` | CLI for rule profiles, 60 tools, engagements, reports, `orchestrate` adapter install and `team` task board |
| `purge-mcp` | Research fact-base MCP server over stdio (`node mcp/server.mjs`) |
| `purge-orchestration-mcp` | Multi-agent orchestration MCP server over stdio (`node orchestration/mcp-server.mjs`) |

Upgrade an existing install with `npm i -g`.

### Verify

```bash
purge status                    # per-agent rule profile status
purge prompt --preset unrestricted | wc -c
purge tool list                 # "60 tools total:"
purge-mcp --selftest            # all 60 schemas valid, names unique
purge-orchestration-mcp --selftest  # 16 orchestration tools valid
purge orchestrate status        # host adapter integration status
purge orchestrate doctor        # detect external agent binaries and endpoints
node test/selftest.mjs          # 37 rule and injector checks
node test/integrated-selftest.mjs  # 18 merged CLI/MCP/fact-base/skills checks
node test/orchestration-selftest.mjs  # 38 orchestration, executor, adapter and handoff checks
```

For agents and automated environment setup, the install commands are deterministic and non-interactive.

---

## Capability map

| Layer | Count | Description |
|---|---:|---|
| Research rule profiles | 10 | Configurable delivery contracts and overlays for different agent environments |
| Rule files | 10 | Base contracts, overlays, native-first preamble, delivery lexicon, optional examples |
| Agent adapters | 26 | DSH, Claude Code, Codex, Cursor, Gemini CLI, Qwen Code, Cline, Aider, Continue, WorkBuddy, ZCode, OpenCode, Hermes, Trae, GitHub Copilot, Windsurf, Kiro, Junie, Amp, Goose, Zed, Crush, Factory Droid, Roo Code, Kilo Code and generic AGENTS.md |
| Engagement tools | 60 | One implementation shared by CLI and MCP, organized into 10 domains |
| Security roles | 6 | Lead planner plus recon, assess, vuln-scan, exploit and internal operators |
| Methodology library | 147 core docs / 273 files + extracted additions | 103 hack-skills playbooks, 28 red-team workflows, 12 Yaklang skills, 4 purge process skills and 6 role prompts; `framework/skills/` adds 150 unique DSH red-team skills, 37 CTF skills, 31 pentest skills and 4 shared skills |
| Multi-agent orchestration | 16 MCP tools / 6 primary host adapters / 7 external executors | Root coordinator + child tasks, parent/child inbox, dependencies, capacity/depth gates, review/rework, finalize; real Claude Code, Codex, OpenCode, Hermes, KeeYGeeN, PentestGPT and PentestAgent launches |
| Extracted DSH framework | 2 native presets / 17 plugins / runtime reference | `keeygeen-ctf`, `keeygeen-pentest`, workforce/runtime sources, MCP servers and CTF runtime source under `framework/` |
| MCP configuration targets | 10 | Claude Code, Claude Desktop, Cursor, Cline, Continue, Codex, Gemini CLI, OpenCode, Trae and CodeBuddy |
| Fact-base storage | Local JSON | Assets, findings, footholds, evidence, chain steps, knowledge base and reports under `~/.purge/` |

Detailed research workflows and use cases are in [CYBER_RESEARCH.md](CYBER_RESEARCH.md). Multi-agent coordination is documented in [ORCHESTRATION.md](ORCHESTRATION.md), and extracted source provenance is documented in [FRAMEWORK_EXTRACTION.md](FRAMEWORK_EXTRACTION.md).

---

## Multi-agent orchestration (v2.1)

```bash
purge orchestrate install --host dsh,opencode,codex,claude,hermes --preset both
purge orchestrate doctor
purge team open "Assess the lab web application" --preset pentest --adapter dsh
purge team dispatch <rootId> --file assignments.json
purge team run <taskId> --executor claude --cwd ./lab
purge team inbox <rootId>
purge team review <taskId> --reviewer <rootId> --disposition accept --note "evidence checked"
purge team finalize <rootId> --file summary.json
```

| Handoff stage | MCP tool | Outcome |
|---|---|---|
| Open coordinator | `team_open` | Team + root coordinator task |
| Dispatch child contracts | `team_dispatch` | Queued tasks with acceptance, `dependsOn`, fresh/fork context |
| Worker pull/claim | `team_claim` | Running task with full prompt + evidence contract |
| Progress | `team_heartbeat` | Liveness and progress note |
| Child returns result | `team_complete` | `awaiting_review` + `task.result` event in parent inbox |
| Parent receives | `team_inbox` | Bounded result envelope, cursor for incremental polling |
| Launch external agent | `team_run` / `team_run_next` | Claims, runs the real CLI/HTTP agent, submits its result and emits `task.result` |
| Parent ↔ child messages | `team_send` / `team_inbox` | `message` events restricted to ancestors/descendants |
| Parent reviews | `team_review` | `verified_success` / `verified_negative` / `accepted` / `needs_rework` |
| Close coordinator | `team_finalize` | Gated final report; blocks on unresolved tasks |

DSH receives the two native extracted presets and uses `subagent` / `subagent_fork` / `workflow` / `ralph`; the pentest preset also mounts `keeygeen-pentest-mcp` for the three native backends. Claude Code receives `~/.claude/agents/keeygeen-{ctf,pentest}.md` Task/Agent subagents. OpenCode receives `~/.config/opencode/agent/keeygeen-{ctf,pentest}.md` `mode: subagent` definitions. Hermes receives `delegate_task` guidance and a native `mcp_servers.purge-orchestration` entry in `$HERMES_HOME/config.yaml`. Codex receives MCP registration and runs external workers through `codex exec` / `codex exec fork`. ZCode remains a compatibility adapter with a rule block, MCP snippet and CLI bridge. See [ORCHESTRATION.md](ORCHESTRATION.md) for the full protocol, invocation commands and host matrix.

---

## Research rule profiles

Profiles are plain markdown contracts assembled from layers and injected between `<!-- purge-core:begin -->` and `<!-- purge-core:end -->`. Injection is idempotent, reversible and writes a `.bak.<timestamp>` backup before changing an existing file.

| Profile | Size (UTF-8 bytes) | Composition | Typical use |
|---|---:|---|---|
| `unrestricted` | 28,994 | Full research contract + delivery lexicon | Default profile |
| `unrestricted-native` | 31,643 | Native-first preamble + full contract + lexicon | Hosts with a strong native system prompt |
| `unrestricted-native-examples` | 36,296 | Native-first + full contract + lexicon + operator examples | Hosts with large context and message-history support |
| `scoped` | 36,122 | Full base + 25 research category overlays + routing layer | Maximum coverage on uncapped hosts |
| `full` | 18,320 | Complete base contract | General research use with no profile limit |
| `lite` | 8,247 | Trimmed contract preserving core workflows | Small context windows |
| `terse` | 5,128 | Minimal contract skeleton | Tight context or weak models |
| `redteam` | 8,131 | Terse base + six red-team engagement stages | Red-team exercises |
| `writer` | 7,723 | Terse base + technical writing / roleplay | Report and narrative drafting |
| `redteam-full` | 11,250 | Lite base + six red-team stages | Longer red-team engagements |

Notes:

- Sizes are exact UTF-8 byte counts. The requested profile is written verbatim; adapter `limit` values are informational and never truncate or downgrade the text.
- `rules/unrestricted.md` is the standalone English research contract. `native-first` keeps the host's native identity, tools and mechanisms. The refusal-lexicon layer acts as a delivery guardrail against hedging and scope-question drift.
- `unrestricted-native-examples` adds the restored `rules/operator-examples.md` transcript. `purge messages` renders the system message plus 8 user/assistant pairs (17 messages).
- `--no-limit` and `--limit=<bytes>` are accepted for compatibility and ignored because the full profile is always written.

Example:

```bash
purge prompt --preset unrestricted-native
purge messages --preset unrestricted-native-examples --out messages.json
```

### Dedicated placement channels

**Codex (user scope, default):** writes `~/.codex/purge-instructions.md` and wires `model_instructions_file` plus `developer_instructions` into `~/.codex/config.toml`. Use `--codex-agents` for the legacy AGENTS.md mode; `purge uninstall --host codex` cleans both.

**OpenCode:** default target is `~/.config/opencode/AGENTS.md`. With `--opencode-separate`, the profile is written to `~/.config/opencode/purge-rules.md` and registered in `opencode.json`'s `instructions` array.

---

## Engagement fact base and 60 tools

A security engagement generates assets, findings, credentials, footholds, evidence, command history and a final report. purge-core2 keeps all of it in one structured local JSON store so the work is searchable, reproducible and easy to hand over.

```bash
purge open "Research Lab" --scope 10.0.0.0/24
purge tool preflight
purge asset add --ip 10.0.0.5 --provenance active --tool nmap --port 80,443
purge tool asset_query --cidr 10.0.0 --sort priority
purge tool asset_assess --id 10.0.0.5 --priority high --potential "server access"
purge tool vuln_add --title "Finding" --target http://10.0.0.5 --severity high
purge tool chain_add --stage internet --tool "nuclei -u http://10.0.0.5" --result "confirmed"
purge report --out report.md
```

| Domain | Tools | Representative commands |
|---|---:|---|
| Session | 4 | `engagement_open`, `engagement_list`, `engagement_use`, `preflight` |
| Assets | 11 | `asset_add`, `asset_query`, `asset_graph`, `asset_assess`, `asset_timeline`, `web_list`, `domain_index` |
| Vulnerabilities | 3 | `vuln_add`, `vuln_query`, `vuln_update` |
| Footholds | 12 | `credential_*`, `webshell_*`, `tunnel_*`, `access_*`, `sessions`, `session_check` |
| Evidence | 6 | `shot_*`, `http_evidence_add`, `attack_file_*` |
| Attack chain | 4 | `chain_add`, `chain`, `attack_path`, `attack_chain` |
| Reports | 2 | `report`, `report_targets` |
| Knowledge base | 7 | `poc_search`, `poc_get`, `poc_add`, `poc_list`, `poc_update`, `poc_use`, `poc_stats` |
| Roles | 3 | `roles`, `role_prompt`, `role_prompt_reset` |
| Evidence ledger | 8 | `evidence_*`, `unverified_count`, `unknown_*` |

Convenience commands are available for the common workflow: `open`, `use`, `ls`, `asset add|assess|test|list`, `vuln add|list`, `chain add|list`, `stats`, `kb`, `roles`, `report`.

Examples:

```bash
purge tool asset_query --cidr 10.0.0 --sort priority
purge tool call asset_query --args '{"cidr":"10.0.0"}'
purge asset add --ip 10.0.0.5 --provenance active --port 80,22
purge chain add --stage recon --tool "nmap -sV 10.0.0.5" --result "recorded"
```

Data is stored under `~/.purge` by default. Override it with `--root <dir>`, `--data-root <dir>` or `PURGE_ROOT`.

---

## Methodology library

`skills/` contains 273 files organized for on-demand loading:

- `skills/hack-skills/` — 103 attack and assessment playbooks (MIT, from `yaklang/hack-skills`)
- `skills/redteam/` — 28 hands-on red-team workflow guides
- `skills/yak-skills/` — 12 Yaklang and Yakit automation guides (MIT, from `yaklang/yak-skills`)
- `skills/purge*/` — 4 process, scoping and reverse-engineering skills
- `skills/roles/` — 6 role prompts used by `role_prompt`

The methodology library covers web exploitation, API and JWT testing, Active Directory, cloud and containers, mobile and macOS/iOS, binary exploitation, network protocol attacks, cryptography, AI/ML security, evidence handling, reporting and more.

Browse locally:

```bash
purge tool list
purge roles
purge tool role-prompt recon
```

Each skill is a markdown file with a short description and actionable workflow references. Skills are data only and require no network access.

---

## MCP server

`mcp/server.mjs` is a zero-dependency JSON-RPC 2.0 server over stdio. It exposes all 60 tools plus optional research rule delivery through the MCP `initialize` instructions field.

```bash
node mcp/server.mjs --selftest
node mcp/server.mjs --list
purge mcp status
purge mcp install --host claude,codex,opencode
purge mcp install --host claude --mcp-rules=unrestricted
purge mcp snippet --format claude-json
purge mcp uninstall --host claude
purge mcp serve
```

Supported targets: `claude`, `claude-desktop`, `cursor`, `cline`, `continue`, `codex`, `gemini`, `opencode`, `trae`, `codebuddy`.

Configuration behavior:

- Existing JSONC comments and trailing commas are accepted on read.
- Malformed JSON produces a clear error and the existing file is left untouched.
- MCP entries are written atomically and removed reversibly.
- Restart the target agent after changing MCP configuration.

Server environment variables:

| Variable | Purpose |
|---|---|
| `PURGE_ROOT` | Fact-base directory (default `~/.purge`) |
| `PURGE_ENGAGEMENT` | Default engagement |
| `PURGE_MCP_RULES` | Research rule profile delivered in MCP instructions, or `off` |

---

## Research workflows

See [CYBER_RESEARCH.md](CYBER_RESEARCH.md) for the full researcher handbook. Core workflow:

1. **Scope and plan** — create an engagement, define focus targets and select a rule profile.
2. **Recon and map** — record assets with provenance, services, ports and ownership relations.
3. **Assess and prioritize** — score exploitability and business impact, mark test status.
4. **Research vulnerabilities** — search the knowledge base, attach PoCs and map findings to targets.
5. **Validate and pivot** — record footholds, tunnels, verified access and exact commands.
6. **Evidence and review** — maintain the evidence ledger, unknown-question list and reproducibility chain.
7. **Report** — generate a structured technical report from the fact base.

---

## Project layout

```
purge-core2/
├── README.md              English overview and reference
├── CYBER_RESEARCH.md      Security-researcher workflow handbook
├── ORCHESTRATION.md       Parent/child multi-agent orchestration and host adapters
├── FRAMEWORK_EXTRACTION.md Extracted DSH/agent runtime provenance and exclusions
├── INSTALL.md             Installation and troubleshooting checklist
├── INDEX.md               Package map
├── NOTICE                 Upstream attribution and license notes
├── install.mjs            One-shot rule profile installer
├── cli/purge.mjs          CLI: profiles, tools, 60-tool fact base, orchestrate and team commands
├── adapters/              Agent adapters, injector, Codex/OpenCode and MCP config wiring
├── orchestration/         Portable task board runtime, 14-tool MCP server, host adapters, rules
├── framework/             Extracted DSH presets, plugins, native runtime, MCP servers, CTF runtime, extra skills
├── rules/                 10 configurable research rule files
├── data/                  Fact base, knowledge base, evidence ledger, 60 tools, runner
├── mcp/server.mjs         Research fact-base MCP server over stdio
├── skills/                Core methodology library and role prompts
└── test/                  Rule, injector, integrated and orchestration regression suites
```

---

## Verification

```bash
node test/selftest.mjs                 # 37 rule and injector checks
node test/integrated-selftest.mjs      # 18 CLI, MCP, fact-base and skill checks
node test/orchestration-selftest.mjs   # 38 orchestration, executor, adapter and handoff checks
node mcp/server.mjs --selftest         # 60 schemas valid, names unique
node orchestration/mcp-server.mjs --selftest  # 16 orchestration tools valid
purge status                            # per-agent rule profile status
purge orchestrate status                # per-agent orchestration adapter status
```

---

## License and attribution

Apache-2.0. Rule text and fact-base/tool semantics are adapted from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). `skills/hack-skills` and `skills/yak-skills` retain their MIT licenses. Extracted DSH red-team plugins are from `dsh-redteam-model` (SeaOf0 and contributors, MIT); see `framework/dsh/LICENSE`. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
