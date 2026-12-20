# keeygeen-workbench

**English**

> **Portable multi-agent orchestration and security-research methodology for AI coding agents.**
>
> One parent/child task-board protocol, taught through `AGENTS.md` and host-specific adapters. Each agent keeps its own native child mechanism: DSH is DSH, Claude Code uses Task/Agent, OpenCode uses subagents, Codex uses `codex exec`, Pi uses `pi --mode json` workers, Hermes uses `delegate_task`.

keeygeen-workbench is built for security researchers, penetration testers, red-team operators, AppSec engineers and CTF players who work across several AI coding agents. It separates **method and mechanism** from **host-specific execution**, so the same coordination discipline works in every agent without pretending every agent works the same way.

---

## What this project is

| Layer | What it provides | Where it lives |
|---|---|---|
| Orchestration method and runtime | Parent/child task contracts, `fresh` / `fork` context, `dependsOn`, concurrency and depth limits, claim/heartbeat/complete/fail, parent and child inboxes, review `accept`/`rework`, result grading, evidence parsing, finalize gate | `orchestration/` |
| Host adapter layer | Per-host instructions, native child-agent setup, MCP registration, external CLI launchers | `adapters/` and `orchestration/adapters.mjs` |
| DSH adapter | DSH-native presets, native subagent/subagent_fork configuration, DSH plugins/runtime reference | `adapters/dsh/` |
| Portable external executors | Real headless invocation of Claude Code, Codex, OpenCode, Hermes and Pi | `orchestration/executors.mjs`, `orchestration/workers.mjs` |
| Skills | Methodology libraries for CTF, pentest, reverse engineering, red-team and shared workflows | `skills/` |
| Knowledge and verification methods | Pointer-first retrieval, answer isolation, verified-only write-back, method cards, review closure | `KNOWLEDGE_METHODS.md`, `skills/shared/` |
| MCP servers | Engagement fact-base MCP and 16-tool orchestration MCP | `mcp/server.mjs`, `orchestration/mcp-server.mjs` |
| Rules and fact base | 10 research rule profiles, 60 engagement tools, local JSON fact base, reports | `rules/`, `data/`, `cli/` |

There is **no top-level `framework/` directory** and no bundled Kali-specific external agent runtime. DSH-specific material belongs to the DSH adapter; generic skills belong to `skills/`; MCP servers belong to `mcp/` or `orchestration/`.

---

## Core idea: same method, different host mechanisms

The method is always the same:

1. **Open a team** and keep the root coordinator id.
2. **Decompose** work into bounded task contracts with acceptance criteria, evidence requirements, executor, context mode and optional dependencies.
3. **Dispatch** independent branches in parallel; use `fresh` unless a child genuinely needs inherited context.
4. **Start workers using the host's own mechanism** - never imitate another host.
5. **Claim -> work -> heartbeat -> complete/fail**, with concrete reproducible evidence.
6. **Read the parent inbox**, accept verified results, request rework when evidence is missing.
7. **Finalize only when every task is settled**; the finalize gate blocks while queued, running, awaiting-review, needs-rework or failed tasks remain.

The result contract is shared by every host:

```text
artifact:<path> sha256:<64-hex>
evidence:<reproducible reference: command output, request/response, hash or file pointer>
negative:<reproducible ruled-out branch>
platform:{raw platform receipt JSON}
```

Grading is explicit:

| Status | Meaning |
|---|---|
| `verified_success` | Accepted with reproducible evidence, hashed artifact, negative branch or platform receipt |
| `verified_negative` | Hypothesis ruled out with reproducible evidence |
| `accepted` | Accepted without enough evidence; remains unverified |
| `needs_rework` | Reviewer requested more evidence or correction |

For the full protocol, task lifecycle, state machine, and runnable examples see [ORCHESTRATION.md](ORCHESTRATION.md).

---

## Host adapters

Install the shared method and the host-specific setup:

```bash
purge orchestrate install \
  --host dsh,opencode,codex,claude,hermes,pi \
  --preset both
```

| Host | Native child mechanism used by this adapter | Installed setup | External invocation path |
|---|---|---|---|
| **DSH** | `subagent` (fresh, continuable) and `subagent_fork` (inherited context), plus `workflow` and `ralph` | DSH presets `purge-ctf` and `purge-pentest` under `$DSH_HOME/.agent-presets/`, built from `adapters/dsh/presets/`; both mount `purge` and `orchestration` MCP | `team_run` with executor `claude`, `codex`, `opencode`, `hermes` or `pi`; optional DSH product-provider rows stay disabled until the local DSH install provides them |
| **Claude Code** | Task/Agent tool | `~/.claude/agents/purge-ctf.md`, `~/.claude/agents/purge-pentest.md`; MCP entry in `~/.claude.json` | `team_run` executor `claude` -> `claude -p --output-format stream-json --verbose` |
| **OpenCode** | `task` / subagent tool, `@mention` | `~/.config/opencode/agent/purge-ctf.md`, `purge-pentest.md` with `mode: subagent` (singular `agent/` is the directory loaded by OpenCode CLI 1.19.6); MCP entry in `opencode.json` | `team_run` executor `opencode` -> `opencode run --format json --auto ...` |
| **Codex** | `codex exec` worker (native multi-agent flags are feature-gated in current CLI) | MCP entry in `~/.codex/config.toml`; rule block in `~/.codex/AGENTS.md` | `team_run` executor `codex` -> `codex exec --json ... -o <file>`; fork via `codex exec fork <id> -` |
| **Hermes** | `delegate_task` toolset (fresh isolated child conversations, batch `tasks[]`, default depth 1) | `mcp_servers.purge-orchestration` in `$HERMES_HOME/config.yaml`; rule block in `$HERMES_HOME/SOUL.md` | `team_run` executor `hermes` -> `hermes chat --query-file - -Q --yolo` (prompt on stdin) |
| **Pi** | No in-session subagent tool; use the portable task board with `pi --mode json` workers (fresh process) or `pi --fork <session>` for inherited context | Rule block in `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR`), `before_agent_start` extension `~/.pi/agent/extensions/purge-system-prompt.js`, `APPEND_SYSTEM.md` native fallback, `purge` / `purge-orchestration` in `~/.pi/agent/mcp.json`, repository `skills/` mounted in `~/.pi/agent/settings.json` | `team_run` executor `pi` -> `pi --mode json [--model <model>] [--fork <id>]` (prompt on stdin) |
| **ZCode** (optional) | Documented Task/Agent subagents | Rule block, MCP snippet, CLI bridge | `purge team dispatch/run` |

Key point: **DSH is DSH**. Its adapter installs DSH-native presets and configures DSH-native delegation; it does not ask DSH to behave like Claude Code, Codex, OpenCode, Pi or Hermes. The same applies in reverse for every other host.

### DSH adapter

`adapters/dsh/` contains everything DSH-specific:

- `presets/purge-ctf/` and `presets/purge-pentest/` - installed presets with persona, tools, skills, planning, compaction, `subagent`, `subagent_fork`, `workflow`, `ralph`, and the `purge` / `orchestration` MCP clients;
- `plugins/`, `runtime/native-orchestration-runtime/`, `shared/`, `lib/`, `src/`, `scripts/`, `tests/` - sanitized DSH reference assets kept inside the adapter;
- `reference/` - sanitized host patch reference;
- `README.md` - adapter details and provenance.

See [adapters/dsh/README.md](adapters/dsh/README.md).

---

## System prompt enforcement

`purge install` / `node install.mjs` does not merely write a rule file that the host may treat as optional context. For the primary hosts plus WorkBuddy, TRAE Work and Cline it enforces the rule body into the real system prompt using that host's own extension point:

| Host | Native rule file | System-prompt mechanism installed |
|---|---|---|
| **DSH** | `$DSH_HOME/AGENTS.md` | `$DSH_HOME/cordis.patch.yml` (home-level patch applied to every profile) loads `$DSH_HOME/purge-system-prompt/index.js`; the plugin calls `ctx.systemPrompt.section()` and reads `AGENTS.md` at request time |
| **OpenCode** | `~/.config/opencode/AGENTS.md` (or `purge-rules.md` with `--opencode-separate`) | `~/.config/opencode/plugin/purge-system-prompt.js` hooks `experimental.chat.system.transform` and pushes `<purge-core-system>...</purge-core-system>` into the system prompt array on every request |
| **Pi** | `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR` honored; project `AGENTS.md`) | `~/.pi/agent/extensions/purge-system-prompt.js` runs on `before_agent_start`, reads managed `AGENTS.md` files at request time, injects one `<purge_core>` system-prompt section, strips managed blocks from duplicate context/append copies, and preserves unrelated content in its original context. Survives project `.pi/APPEND_SYSTEM.md` override, CLI `--append-system-prompt` replacement and `--no-context-files`; edits apply on the next run without `/reload`. `~/.pi/agent/APPEND_SYSTEM.md` is the native fallback when extensions are disabled (`--no-extensions`). Rule and orchestration installs share the extension through an ownership record so one uninstall does not remove the other's hook. |
| **Claude Code** | `~/.claude/CLAUDE.md` | `CLAUDE.md` is only context in Claude Code. Install also writes `~/.claude/purge-system-prompt.md` and a `~/.purge/bin/claude` (plus `claude.cmd`) wrapper that injects `--append-system-prompt-file`; managed PATH blocks are added to bash/zsh/profile/fish startup files (POSIX) and PowerShell profiles (Windows); the headless `team_run` executor also adds this flag automatically |
| **Codex** | `~/.codex/purge-instructions.md` (legacy `~/.codex/AGENTS.md` via `--codex-agents`) | `~/.codex/config.toml`: `model_instructions_file` + `developer_instructions` (true system + developer layer); legacy AGENTS.md block is stripped to avoid a duplicate user-role copy |
| **Hermes** | `$HERMES_HOME/SOUL.md` | Hermes loads `SOUL.md` as identity slot #1 inside its stable system prompt; no extra hook is required |
| **WorkBuddy** | `~/.workbuddy/AGENTS.md` (`$WORKBUDDY_CONFIG_DIR` / `~/.workbuddy-ai` supported) | Install appends the rule block into `personalization.customPrompt` in `~/.workbuddy/app/app-config.json` (legacy fallback `~/.workbuddy/settings.json`), WorkBuddy's system-prompt identity slot; the user's own custom prompt and other config keys are preserved |
| **TRAE Work / Trae** | `~/.trae-cn/user_rules/purge.md` (international `~/.trae/user_rules/purge.md`); project `.trae/rules/purge.md` | Rule files are written with TRAE frontmatter `alwaysApply: true`, so TRAE always loads them into its prompt's `<user_rules>` rules section rather than treating them as optional/manual rules. Project `AGENTS.md`/`CLAUDE.md` import toggles are not needed |
| **Cline (VS Code)** | `~/.cline/rules/purge.md`; project `.clinerules/purge.md` | Native Cline Rules (always-active md rules) are injected into Cline's system prompt before every request (global and workspace rules combined; workspace wins conflicts); `~/.cline/rules` is the current global rules directory |

Other rule adapters keep writing their own native rule files (`~/.gemini/GEMINI.md`, `~/.cursor/AGENTS.md`, `.cursor/rules/purge.mdc`, and so on); whether those files enter a system prompt or a context message is defined by that host. `purge status` reports the installed system-prompt bridge for DSH, OpenCode, Pi, Claude Code, Codex, Hermes and WorkBuddy, and flags the native rules layer for TRAE Work and Cline. Project-scope installs write project rule files and, for OpenCode/Claude/WorkBuddy, the bridge files; the DSH home patch is global and points at the selected `AGENTS.md`. Uninstall removes the hooks/plugins/wrappers/customPrompt block and restores user content.

---

## Portable external executors

When a task genuinely benefits from a different agent runtime, `team_run` (MCP) or `purge team run <taskId>` (CLI) launches one of five portable executors, captures its final text and session/thread id, and settles the board task automatically.

| Executor | Fresh invocation | Fork / resume |
|---|---|---|
| `claude` | `claude -p --output-format stream-json --verbose` (prompt on stdin) | `--resume <id> --fork-session` |
| `codex` | `codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>` (prompt on stdin) | `codex exec fork <id> -` (fork/resume reject `--sandbox` and `-C`; sandbox is set with `-c sandbox_mode=...`) |
| `opencode` | `opencode run --format json --auto [--agent <name>]` (prompt on stdin) | `--session <id> --fork` |
| `hermes` | `hermes chat --query-file - -Q --yolo` (prompt on stdin; `session_id:` on stderr) | `--resume <id>` (optionally `--worktree`); no context fork |
| `pi` | `pi --mode json [--model <model>]` (prompt on stdin; JSONL session header + events) | `--fork <session id>`; `--no-session` for ephemeral runs |

Overrides: `CLAUDE_BIN`, `CODEX_BIN`, `OPENCODE_BIN`, `HERMES_BIN`, `PI_BIN`, and `PURGE_<EXECUTOR>_ARGS` for fixed extra arguments. `purge orchestrate doctor` probes the local PATH. On Windows, `.cmd`/`.bat` npm shims are supported and prompts still travel only over stdin.

External CLIs must be installed and authenticated by the user. Tasks without an independently verified artifact (orchestrator-recomputed SHA-256 match) remain `accepted` (unverified), never `verified_success`.

---

## Quick start

```bash
git clone https://github.com/keke4444/keeygeen-workbench.git
cd keeygeen-workbench

# 1. Optional: install the research rule profile into detected agents
node install.mjs

# 2. Install orchestration rules + host-native setup + MCP registration
node cli/purge.mjs orchestrate install --host dsh,opencode,codex,claude,hermes,pi --preset both
node cli/purge.mjs orchestrate doctor

# 3. Open a team and dispatch a contract
node cli/purge.mjs team open "Assess the lab web application" --preset pentest --adapter dsh

cat > assignments.json <<'JSON'
{
  "assignments": [
    {
      "key": "recon",
      "prompt": "Map the lab target and record reachable endpoints.",
      "acceptance": ["asset inventory with provenance", "each endpoint has reproducible evidence"],
      "executor": "claude",
      "context": "fresh",
      "cwd": "./lab"
    }
  ]
}
JSON
node cli/purge.mjs team dispatch <rootId> --file assignments.json

# 4a. Launch a portable external worker for a task
node cli/purge.mjs team run <taskId> --executor claude --cwd ./lab

# 4b. Or let a host-native worker claim and complete it
node cli/purge.mjs team claim <workerId> --task <taskId>
node cli/purge.mjs team complete <taskId> --file result.json

# 5. Receive, review and finalize
node cli/purge.mjs team inbox <rootId>
node cli/purge.mjs team review <taskId> --reviewer <rootId> --disposition accept --note "evidence checked"
node cli/purge.mjs team finalize <rootId> --file summary.json
```

Global npm install also exposes `purge`, `purge-mcp` and `purge-orchestration-mcp` binaries:

```bash
npm i -g https://github.com/keke4444/keeygeen-workbench.git
purge orchestrate install --host dsh,opencode,codex,claude,hermes,pi --preset both
```

---

## Orchestration MCP tools

`orchestration/mcp-server.mjs` exposes 16 tools over JSON-RPC 2.0 stdio and handles calls concurrently, so a long `team_run` does not block inbox or status calls.

| Tool | Purpose |
|---|---|
| `team_open` | Create a team and root coordinator task |
| `team_status` | Counts, capacity, unresolved ids and task list |
| `team_dispatch` | Create 1-32 child contracts with dependencies and metadata |
| `team_claim` | Atomically claim a queued or rework task |
| `team_heartbeat` | Update progress note and liveness |
| `team_complete` | Validate output, parse evidence/artifacts/negative/platform signals, emit `task.result` to parent inbox |
| `team_fail` | Record failure and emit `task.failed` |
| `team_inbox` | Read child results, failures, messages and rework notices with a cursor |
| `team_send` | Ancestor/descendant messages only |
| `team_review` | `accept` or `rework`; only evidence-backed acceptance becomes `verified_success` |
| `team_cancel` | Cancel an open child task |
| `team_finalize` | Finalize gate; blocks on unresolved tasks unless `force=true` |
| `team_run` | Claim a task, run an external CLI executor, submit result automatically |
| `team_run_next` | Pick and run the next dependency-ready external task |
| `team_adapters` | Host capabilities, native methods, executor definitions and detected binaries |
| `team_runtime_info` | Protocol version, tool names, statuses and executor ids |

```bash
node orchestration/mcp-server.mjs --selftest
node orchestration/mcp-server.mjs --list
```

---

## Skills, MCP, rules and fact base

| Directory | Content |
|---|---|
| `skills/hack-skills/` | 103 offensive-security playbooks |
| `skills/redteam/` | 28 red-team workflow docs |
| `skills/yak-skills/` | 12 Yaklang skills |
| `skills/ctf/` | CTF methodology skills |
| `skills/pentest/` | Pentest assessment skills |
| `skills/reverse/` | Portable reverse-engineering and security-assessment library: 44 SKILL modules, routing matrix, ops contracts, field journal, helper scripts (MIT) |
| `skills/ctf-sandbox/` | Competition sandbox orchestrator plus 41 downstream `competition-*` tracks (GPL-3.0, separate license in that directory) |
| `skills/dsh-redteam/` | DSH red-team skill collection |
| `skills/shared/` | Shared knowledge-retrieval, verification-ledger, independent-review and cooperation skills |
| `skills/purge*/`, `skills/roles/` | Purge process skills and 6 role prompts |
| `mcp/server.mjs` | 60-tool engagement fact-base MCP server over stdio |
| `orchestration/mcp-server.mjs` | 16-tool multi-agent orchestration MCP server over stdio |
| `rules/` | 10 configurable research rule profiles (default `unrestricted`, 28,994 B UTF-8) |
| `data/` | Local JSON fact base (sensitive credential/WebShell/session/evidence fields encrypted at rest), knowledge base, evidence ledger, tool runner |
| `cli/purge.mjs` | CLI for profiles, orchestrate install, team board, tools, engagements and reports |

The 10 rule profiles are `unrestricted`, `unrestricted-native`, `unrestricted-native-examples`, `scoped`, `full`, `lite`, `terse`, `redteam`, `writer` and `redteam-full`. Injection is idempotent, reversible and writes a `.bak.<timestamp>` backup. See [CYBER_RESEARCH.md](CYBER_RESEARCH.md) and [INSTALL.md](INSTALL.md).

Knowledge handling follows [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md): retrieval returns pointers that must be read at the source, historical answers are stripped at the retrieval exit, candidates stay separate from verified results, and only verified sanitized outcomes are written back. The operational checklists are `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

Fact-base writes use a cross-process lock and atomic replacement; sensitive fields are encrypted at rest with a local key (`facts.key`, or a `PURGE_FACTS_KEY` override), list responses mask credentials and WebShell keys, and exported reports redact sensitive values. Orchestration verification only marks a result verified when the orchestrator recomputes an artifact's SHA-256 and it matches; self-reported references, platform receipts and coordinator notes are recorded as unverified claims.

---

## Repository layout

```text
keeygeen-workbench/
├── AGENTS.md                 orchestration method for AI agents + project guide
├── README.md                 this file
├── ORCHESTRATION.md          protocol, task lifecycle, host matrix and examples
├── CYBER_RESEARCH.md         security-researcher workflow handbook
├── KNOWLEDGE_METHODS.md      retrieval, answer isolation, verification and write-back methods
├── INSTALL.md                installation, verification and troubleshooting
├── INDEX.md                  package map
├── NOTICE                    attribution and license notes
├── adapters/
│   ├── hosts.mjs             rule-file adapters for 27 agents
│   ├── codex.mjs             Codex system-layer channel
│   ├── opencode.mjs          OpenCode instructions channel
│   ├── pi.mjs                Pi before_agent_start bridge + APPEND_SYSTEM.md fallback + settings.json skills mount
│   ├── system-prompt.mjs     DSH/OpenCode/Claude system-prompt bridges
│   ├── mcp-config.mjs        MCP config generation/install/inspect
│   └── dsh/                  DSH-specific presets, plugins, runtime, shared, reference
├── orchestration/            core task board, MCP server, adapters, executors, workers, RULES.md
├── mcp/server.mjs            engagement fact-base MCP server
├── skills/                   methodology libraries
├── rules/                    research rule profiles
├── data/                     fact base, tools, knowledge, evidence, runner
├── cli/purge.mjs             zero-dependency CLI
└── test/                     selftests
```

---

## Verify

```bash
node test/selftest.mjs                 # 39 rule/injector/system-prompt checks
node test/integrated-selftest.mjs      # 18 CLI/MCP/fact-base/package checks
node test/orchestration-selftest.mjs   # 36 orchestration/executor/adapter checks
node mcp/server.mjs --selftest         # 60 tools valid
node orchestration/mcp-server.mjs --selftest  # 16 tools valid
node cli/purge.mjs orchestrate adapters
node cli/purge.mjs orchestrate doctor
```

Zero runtime dependencies. Node >= 18.

---

## Design principles

- **Method first**: the task board, evidence contract and review gate are host-independent.
- **Adapters stay host-specific**: DSH presets live in `adapters/dsh/`, Claude/OpenCode agent files are written by their adapters, Pi gets a `before_agent_start` extension + `APPEND_SYSTEM.md` fallback + `settings.json` skills mounting + `pi --mode json` workers, Hermes gets its own `mcp_servers` config and `delegate_task` guidance.
- **No environment-specific agents bundled**: KeeYGeeN, PentestGPT, PentestAgent, Kali services and CTF runtimes from one private lab are not part of this repository. A host that has extra backends can wire them through its own local configuration.
- **Skills in `skills/`, MCP in `mcp/`, adapters in `adapters/`**: no top-level `framework/` directory.
- **Evidence over assertion**: missing evidence stays unverified; finalize is blocked until tasks settle.
- **Pointer-first knowledge, verified write-back**: search hits are pointers that must be opened at their source; historical answers are stripped at one retrieval exit; only verified, sanitized results enter reusable knowledge.
- **Reversible install**: marker blocks, idempotent updates, backups and clean uninstall.
- **Zero dependencies**: plain Node ESM, no build step, local-first.

---

## Attribution

Apache-2.0. Rule text and fact-base/tool semantics are adapted from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). `skills/hack-skills` and `skills/yak-skills` retain their MIT licenses. `skills/reverse/` and `skills/ctf-sandbox/` are ported from [zhaoxuya520/reverse-skill](https://github.com/zhaoxuya520/reverse-skill) via the `dhicoc/dsh-reverse-skill` DSH package: `skills/reverse/` is MIT (including `skills/reverse/pentest-tools/src-hunter/` MIT by MyuriKanao), while `skills/ctf-sandbox/` is GPL-3.0 in its own directory and is not relicensed under Apache-2.0. DSH adapter reference assets are from `dsh-redteam-model` (SeaOf0 and contributors, MIT); see `adapters/dsh/LICENSE`, `adapters/dsh/UPSTREAM_README.md` and [NOTICE](NOTICE).
