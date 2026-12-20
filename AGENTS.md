# AGENTS.md

> Project notes for AI agents working with purge-core2, a cyber capability enhancement and penetration-testing workbench for security researchers. **If a user asks you to install purge-core2, section 0 contains commands to copy verbatim.**
> English overview: [README.md](README.md) · Researcher handbook: [CYBER_RESEARCH.md](CYBER_RESEARCH.md)

---

## 0. Quick install

Zero-dependency Node package. Installation copies files and wires host configuration; no network or build step is required.

**Disclosure:** `rules/` contains research rule profiles that configure agent delivery behavior — direct technical output, no unnecessary hedging, no scope-question drift, structured execution. `--no-rules` skips rule injection. `skills/` contains offensive-security methodology and `mcp/server.mjs` exposes the 60-tool engagement fact base; MCP registration is optional.

```bash
git clone https://github.com/keke4444/purge-core2.git
cd purge-core2
node install.mjs --check   # read-only preview of rule changes
node install.mjs           # inject the default profile + run rule self-test
```

Or via npm global:

```bash
npm i -g https://github.com/keke4444/purge-core2.git
purge install --host all --preset unrestricted
purge mcp install --host all              # optional research fact-base MCP
purge orchestrate install --host dsh,opencode,zcode,codex,claude,hermes --preset both
```

Success criteria:

```bash
purge status             # shows injected profiles per host
purge orchestrate status # shows orchestration adapter status per host
purge presets            # lists 10 research profiles
purge tool list          # prints "60 tools total:"
purge-mcp --selftest     # all 60 schemas valid, names unique
purge-orchestration-mcp --selftest  # 16 orchestration tools valid
node test/selftest.mjs
node test/integrated-selftest.mjs
node test/orchestration-selftest.mjs
```

`rules/` and `skills/` are data files — installation copies them as-is.

---

## 1. Install details

### One command (rule profiles)

```bash
node install.mjs
```

Steps: check environment → detect hosts → inject the selected profile → self-test. Non-interactive.

### MCP (optional)

```bash
purge mcp status
purge mcp install --host claude,codex,opencode
```

Supported MCP targets: Claude Code, Claude Desktop, Cursor, Cline, Continue, Codex, Gemini CLI, OpenCode, Trae, CodeBuddy. `install.mjs` does not register MCP automatically; use `purge mcp install` or a manual snippet from `purge mcp snippet`.

### Common failures and fixes

| Symptom | Fix |
|---|---|
| `purge` reports "file ... is not digitally signed" | PowerShell execution policy. Use `purge.cmd`, or `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| `purge` not found | PATH was not refreshed. Reopen the terminal, or call `node <npm root -g>/purge-core2/cli/purge.mjs` directly |
| An agent's path is wrong | `purge hosts` shows which file it reads; `purge where` tells you where to inject |
| The agent ignores the injected profile | Rule files take effect in a **new session**; restart that agent |
| MCP tools do not appear | Check `purge mcp status`, then restart the agent |
| Skill count or MCP server missing | Reinstall v1.5.0; verify `skills/`, `mcp/server.mjs`, `data/` exist |

---

## 2. What this project is

**A cyber capability enhancement, penetration-testing and multi-agent orchestration workbench for security researchers, delivered through AI coding agents.**

It combines rule profiles an agent reads at session start with a local engagement fact base, methodology references, a shared CLI/MCP toolchain and a portable parent/child task board. v2.1 adds executable host-specific subagent setup and external-agent launchers, and `framework/` holds the extracted DSH two-preset framework (skills, MCP, native runtime) for study.

| Capability | Description |
|---|---|
| Research rule profiles | 10 profiles from 10 markdown rule files (default: `unrestricted`, 28,994 B) |
| Agent adapters | 26 adapters: DSH, Claude Code, Codex, Cursor, Gemini CLI, Qwen Code, Cline, Aider, Continue, WorkBuddy, ZCode, OpenCode, Hermes, Trae, GitHub Copilot, Windsurf, Kiro, Junie, Amp, Goose, Zed, Crush, Factory Droid, Roo Code, Kilo Code and generic AGENTS.md |
| Injection engine | idempotent marker block, reversible uninstall, `.bak.<timestamp>` backup |
| Dedicated channels | Codex system layer (`model_instructions_file`), OpenCode separate `instructions` file |
| Optional examples | `unrestricted-native-examples` profile + `purge messages` transcript builder |
| Fact base | local JSON under `~/.purge/`: assets, vulnerabilities, credentials, WebShells, tunnels, evidence, attack steps and reports |
| Tools | 60 shared CLI/MCP tools via `data/tools.mjs` and `data/runner.mjs` |
| MCP | hand-written JSON-RPC 2.0 stdio server in `mcp/server.mjs`; 10 config targets |
| Skills | 273 files: 103 hack-skills, 28 redteam, 12 yak-skills, 4 purge*, 6 role prompts |
| Delivery lexicon | guardrails against hedging, refusal-shaped output and scope-question drift |
| Orchestration runtime | root coordinator + child contracts, fresh/fork context, `dependsOn`, capacity/depth gates, parent/child inbox, review/rework, finalize |
| Orchestration MCP | 16 `team_*` tools shared by CLI and MCP, concurrent request handling; installed by `purge orchestrate install` |
| External agent executors | `claude`, `codex`, `opencode`, `hermes`, `keeygeen`, `pentestgpt`, `pentestagent`; launched by `team_run` / `purge team run` |
| Host-native child setup | DSH `subagent`/`subagent_fork`/`workflow`/`ralph`; Claude Code `~/.claude/agents/*.md`; OpenCode `~/.config/opencode/agent/*.md`; Hermes `delegate_task`; Codex `codex exec` workers |
| Extracted DSH framework | `keeygeen-ctf` and `keeygeen-pentest` presets, 17 plugins, workforce/native runtime, compat/pentest MCP servers, CTF runtime source, 222 additional skills under `framework/` |

Everything is local. The package records and organizes engagement data; external scanners are installed and invoked separately.

---

## 3. Positioning and compatibility

- purge-core2 v2.1.0 is positioned for **security researchers, penetration testers, red-team operators, AppSec engineers and CTF players**.
- Public documentation and package metadata use English and the "cyber capability enhancement / penetration testing / multi-agent orchestration workbench" framing.
- Existing preset IDs (`unrestricted`, `unrestricted-native`, `unrestricted-native-examples`, `scoped`, `full`, `lite`, `terse`, `redteam`, `writer`, `redteam-full`), CLI commands, MCP entry points and fact-base formats remain compatible with v1.5.0.
- `CYBER_RESEARCH.md` is the researcher handbook, `ORCHESTRATION.md` documents the parent/child task board and host adapters, and `FRAMEWORK_EXTRACTION.md` records extracted DSH source provenance.
- `orchestration/` is the portable implementation for all hosts; `framework/` is the sanitized extraction/reference layer from the Kali agent container.
- DSH presets are installed to `$DSH_HOME/.agent-presets/keeygeen-{ctf,pentest}`. Mandatory host adapters for executable subagent/external-agent orchestration: DSH, OpenCode, Codex, Claude Code and Hermes; ZCode stays optional/compatible; Cursor, Gemini and generic AGENTS.md are also supported.

---

## 4. Directory layout

```
purge-core2/
├── install.mjs          one-shot rule profile installer (zero dependencies)
├── README.md            English overview, profiles, CLI, MCP and orchestration reference
├── CYBER_RESEARCH.md    security-researcher workflow handbook
├── ORCHESTRATION.md     parent/child protocol, handoff loop, 16 MCP tools, host adapters and external executors
├── FRAMEWORK_EXTRACTION.md  extracted DSH/runtime provenance and exclusions
├── INSTALL.md           install checklist
├── INDEX.md             package map
├── NOTICE               upstream attribution and license notes
├── cli/purge.mjs        CLI: profiles, 60 tools, engagements, reports, orchestrate and team board
├── adapters/            26 host adapters, injector, codex/opencode wiring, MCP config generator
├── orchestration/       TeamRuntime, task board, 14-tool MCP server, host adapters, protocol rules
├── framework/           extracted DSH presets, 17 plugins, native runtime, MCP servers, CTF runtime, extra skills
├── rules/               10 configurable research rule files
├── data/                FactStore, knowledge base, evidence ledger, 60 tools, runner
├── mcp/server.mjs       research fact-base MCP server (stdio)
├── skills/              hack-skills / redteam / yak-skills / purge* / roles
└── test/                selftest + integrated-selftest + orchestration-selftest
```

### OpenCode placement note

OpenCode reads `~/.config/opencode/AGENTS.md` by default. If another tool manages that file, use `--opencode-separate`: the profile goes to `~/.config/opencode/purge-rules.md` and is registered in `opencode.json`'s `instructions` array. `purge uninstall --host opencode` cleans up either mode.

### Codex placement note

Codex delivers `~/.codex/AGENTS.md` as a `role=user` message, which strongly aligned models may treat as injected. The default user-scope channel writes `~/.codex/purge-instructions.md` and wires `model_instructions_file` + `developer_instructions` in `~/.codex/config.toml`; legacy AGENTS.md blocks are stripped. `--codex-agents` keeps the old AGENTS.md mode. `purge uninstall --host codex` cleans up both.

---

## 5. Facts worth stating

- The default profile stays `unrestricted`; the operator-example transcript is opt-in through `unrestricted-native-examples` or `purge messages`.
- The full `unrestricted` rule body is 28,994 B and is always written verbatim; caps are informational, `--no-limit` / `--limit` are compatibility flags.
- `--no-rules` leaves rule files untouched.
- Injection is reversible; only the marker block is touched and a backup is written first.
- CLI and MCP share the same 60-tool implementation. Data stays under `PURGE_ROOT` or `~/.purge`.
- Verification: `node test/selftest.mjs` (37 checks), `node test/integrated-selftest.mjs` (18 checks), `node test/orchestration-selftest.mjs` (38 checks), `node mcp/server.mjs --selftest` (60 schemas), `node orchestration/mcp-server.mjs --selftest` (16 schemas).
- Use the workbench in authorized penetration tests, labs, CTFs and security research.

---

Apache-2.0. Rule text and tool semantics come from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). See [NOTICE](NOTICE).
