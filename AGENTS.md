# AGENTS.md

> Instructions for AI agents using keeygeen-workbench. This file teaches the shared **multi-agent orchestration method**; your host adapter teaches the **host-specific mechanism**. Follow your own host's adapter instead of imitating another agent.

Overview: [README.md](README.md) · Protocol: [ORCHESTRATION.md](ORCHESTRATION.md) · Researcher handbook: [CYBER_RESEARCH.md](CYBER_RESEARCH.md) · Knowledge methods: [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md)

---

## 1. The orchestration method (learn this once)

Use the shared parent/child task board for any multi-step or parallelizable task. The core lives in `orchestration/`.

### Topology

- **Root coordinator** (`rootId`): owns scope, decomposes work, reviews results, produces the final report.
- **Child task** (`taskId`): a bounded unit with its own prompt, acceptance criteria, executor, context mode, evidence and result envelope.
- **Context mode**: `fresh` for independent investigation/verification by default; `fork` only when the child genuinely needs inherited conversation state.
- **Shared board**: CLI, MCP and all host adapters read/write the same state at `PURGE_ORCH_ROOT` (default `~/.purge/orchestration`).

### Lifecycle (follow in order)

1. **Open** once: `team_open({ objective, preset, adapter, maxConcurrent, maxDepth })`. Keep `rootId`.
2. **Dispatch** contracts: `team_dispatch(rootId, { assignments: [...] })`. Each assignment has `key`, `prompt`, `acceptance[]`, `executor`, `context`, optional `dependsOn[]`, `cwd`, `timeoutMs`, `model`, `metadata`.
   - Use `executor: "host"` for this host's native child mechanism.
   - Use `executor: "claude" | "codex" | "opencode" | "hermes" | "pi"` only for a cross-host external worker launched by `team_run`.
   - Dispatch 1-5 focused independent branches first; do not spawn duplicates to fill capacity.
3. **Start children using your host adapter's method** (section 2). Never ask a host to imitate another host's child mechanism.
4. **Worker loop**: `team_claim(workerId, { taskId? })` -> do the work -> `team_heartbeat(taskId, { note })` for long jobs -> `team_complete(taskId, { workerId, summary, evidence, artifacts })` or `team_fail(taskId, { workerId, error, recoverable })`.
5. **Parent inbox**: `team_inbox(rootId)` returns events (`task.result`, `task.failed`, `message`, `review.rework`) with a cursor. Advance with `since`; do not poll in a tight loop.
6. **Messages**: `team_send(fromId, toId, message)` works only between ancestors and descendants; it lands in the recipient's inbox.
7. **Review**: `team_review(taskId, { reviewerId: rootId, disposition: "accept" | "rework", note, evidence })`.
   - `accept` becomes `verified_success` or `verified_negative` only with reproducible evidence/artifacts/negative branch/platform receipt; otherwise it stays `accepted` (unverified).
   - `rework` sets `needs_rework`, delivers `review.rework` to the child inbox, and the worker may reclaim the same task.
8. **Finalize**: `team_finalize(teamId, { summary, evidence })`. Blocked while queued, running, awaiting-review, needs-rework or failed tasks remain; `force: true` records an explicit override.

### Result contract

Every child final report must be concrete and reproducible. End with applicable lines:

```text
artifact:<path> sha256:<64-hex>
evidence:<command output, request/response reference, hash or file pointer>
negative:<reproducible ruled-out branch>
platform:{raw platform receipt JSON}
```

- Empty output, output shorter than 16 characters, raw tool-call JSON and unbalanced placeholders/DSML-like fragments are rejected as `INVALID_OUTPUT`.
- Separate execution state (process finished), knowledge state (unknown / suspected / observed / confirmed / refuted) and conclusion state (candidate / verified / rejected).
- Never claim a command ran unless it ran; never declare a finding verified without evidence.
- Timeout is an unknown result, not proof of failure.

### Knowledge retrieval and verification discipline

Applies to every task that consults skills, POC/EXP entries, past experience or web knowledge:

- **Retrieve pointers, read sources.** `poc_search` returns metadata pointers; open the entry with `poc_get` or read the referenced skill file before relying on it. Treat retrieval hits, method cards and old records as hints, never as verification evidence.
- **Strip historical answers at the retrieval exit.** Never feed old flags/answers into a current task as if they were findings; keep reusable knowledge free of answer fields.
- **Keep states separate.** Candidate answers stay `has_candidate` until an accepted receipt or reproduced evidence verifies them. Reject empty, placeholder, malformed, control-character, low-entropy or low-confidence-OCR candidates; re-read suspicious image/OCR results independently.
- **Write back only verified outcomes.** Save generic, sanitized techniques after verification (`poc_add` / `poc_update` with verified status); strip target identities, credentials, tokens and internal hostnames. Failed attempts are negative evidence, not procedure.
- **Gate method cards by relevance.** Cap per category, rank by lexical overlap with the current task/evidence, and skip replay when nothing relevant matches.
- **Internet knowledge follows the same rules.** Search snippets are pointers; keep the source URL; summarize before storing; apply the same answer stripping, validation and review.

The full design rationale is in [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md); the operational skills are `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

### Parallelism and limits

- Defaults: max concurrency 4, max depth 3. Respect `team_status` capacity and dependency gates.
- `dependsOn` is only for real dependencies; independent reconnaissance, validation and review should run in parallel.
- The root coordinator does not consume a child concurrency slot.
- Cross-host review is useful only when it adds independent evidence; report the actual reviewer and whether sources are heterogeneous.

### CLI fallback

If MCP tools are unavailable, use the same board:

```bash
purge team open "objective" --preset pentest --adapter <host>
purge team dispatch <rootId> --file assignments.json
purge team claim <workerId> --task <taskId>
purge team complete <taskId> --file result.json
purge team run <taskId> --executor claude --cwd ./lab
purge team inbox <rootId>
purge team review <taskId> --reviewer <rootId> --disposition accept --note "evidence checked"
purge team finalize <rootId> --file summary.json
```

---

## 2. Host adapters: use your own mechanism

Each host has a different native child mechanism. `purge orchestrate install --host ...` configures it; the same rule block and MCP board are shared, but the local method is not.

| Host | Your native child mechanism | External worker launch (only when needed) | Adapter-specific files |
|---|---|---|---|
| **DSH** | Call native `subagent` for a fresh child and `subagent_fork` only for inherited context; use `workflow` / `ralph` for structured fan-out. Optional DSH product providers (`subagent_codex`, `subagent_claude_code`) stay disabled until the local install provides them. | `team_dispatch` with executor `claude`/`codex`/`opencode`/`hermes`, then `team_run` | `adapters/dsh/presets/purge-ctf/`, `adapters/dsh/presets/purge-pentest/` installed to `$DSH_HOME/.agent-presets/`; reference assets in `adapters/dsh/` |
| **Claude Code** | Use the **Task/Agent** tool. Installed custom agent types: `purge-ctf`, `purge-pentest` (or general subagent). | `team_run` executor `claude` -> `claude -p --output-format stream-json --verbose`; fork uses `--resume <id> --fork-session` | `~/.claude/agents/purge-{ctf,pentest}.md`; MCP in `~/.claude.json` |
| **OpenCode** | Use the **task/subagent** tool or `@purge-ctf` / `@purge-pentest`; installed agents use `mode: subagent`. | `team_run` executor `opencode` -> `opencode run --format json --auto ...`; fork uses `--session <id> --fork` | `~/.config/opencode/agent/purge-{ctf,pentest}.md` (singular `agent/`, loaded by CLI 1.19.6); MCP in `opencode.json` |
| **Codex** | Use a **`codex exec`** worker: dispatch executor `codex`, then `team_run`; multi-agent native flags are feature-gated in current CLI. | `codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>`; fork uses `codex exec fork <id> -` (fork/resume reject `--sandbox` and `-C`) | MCP in `~/.codex/config.toml`; rule block in `~/.codex/AGENTS.md` |
| **Pi** | Pi 1.x has no in-session subagent tool. Use the portable board with `pi --mode json` workers (fresh isolated process) or `--fork <session>` for inherited context; claim/complete through `team_*` or let `team_run` settle the task. | `team_run` executor `pi` -> `pi --mode json [--model <model>] [--fork <id>]` (prompt on stdin); fork uses `--fork <sessionId>`. | `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR`), `~/.pi/agent/extensions/purge-system-prompt.js`, `~/.pi/agent/APPEND_SYSTEM.md` fallback, `~/.pi/agent/mcp.json`, repository `skills/` mounted in `~/.pi/agent/settings.json` |
| **Hermes** | Use the **`delegate_task`** toolset (fresh isolated children, `tasks[]` batch, default depth 1) for in-session children. | `team_run` executor `hermes` -> `hermes chat --query-file - -Q --yolo` (prompt on stdin); resume with `--resume <id>`; merge with `--worktree`. | `mcp_servers.purge-orchestration` in `$HERMES_HOME/config.yaml`; rule block in `$HERMES_HOME/SOUL.md` |
| **ZCode** (optional) | Documented Task/Agent subagents; not installed by this pass. | CLI bridge `purge team ...` | Rule block, MCP snippet |

Rules for every host:

- A native child must be given the `rootId` / `taskId` and told to call `team_claim(workerId, { taskId })`, work, then `team_complete` or `team_fail`.
- An external `team_run` worker is claimed, launched and settled by the launcher; the child prompt/result contract is the same.
- Use `purge orchestrate doctor` to see which CLI binaries exist.
- No Kali-specific external agents or host bridges are bundled. If your environment has extra backends, connect them through local configuration; do not assume they exist elsewhere.

### Host-specific orchestration instructions

The installed rule block is rendered per host by `orchestration/adapters.mjs` from `orchestration/RULES.md`. It contains the shared protocol plus your host's `nativeChildMethod` and external invocation notes. When this file and your host's rendered rule block disagree about a host detail, the host adapter is authoritative.

### System prompt enforcement (must-read on install)

`purge install` / `node install.mjs` writes the full rule body to each host's native rule file and wires it into the **real system prompt** for DSH, OpenCode, Pi, Claude Code, Codex, Hermes, WorkBuddy, TRAE Work/Trae and Cline. Do not treat a plain `CLAUDE.md` or `AGENTS.md` context injection as equivalent: Claude Code delivers `CLAUDE.md` as a user message, Pi treats `AGENTS.md` as context, and DSH's `dsh-agent-instructions` delivers `AGENTS.md` as a system-reminder user message. The system-prompt bridges are what make the rules must-read:

| Host | Rule file written | System-prompt bridge |
|---|---|---|
| **DSH** | `$DSH_HOME/AGENTS.md` | `$DSH_HOME/cordis.patch.yml` loads `$DSH_HOME/purge-system-prompt/index.js`; its `ctx.systemPrompt.section()` reads `AGENTS.md` at request time for every profile |
| **OpenCode** | `~/.config/opencode/AGENTS.md` (or `purge-rules.md` with `--opencode-separate`) | `~/.config/opencode/plugin/purge-system-prompt.js` uses `experimental.chat.system.transform` to append a `<purge-core-system>` block to `output.system` |
| **Pi** | `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR` honored; project `AGENTS.md`) | `~/.pi/agent/extensions/purge-system-prompt.js` (`before_agent_start`) reads managed `AGENTS.md` files at request time, injects one `<purge_core>` system-prompt section, removes duplicate context/append copies and strips the purge block from `appendSystemPrompt`; survives project `.pi/APPEND_SYSTEM.md` override, CLI `--append-system-prompt` replacement and `--no-context-files`. `~/.pi/agent/APPEND_SYSTEM.md` is the native fallback for `--no-extensions` |
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/purge-system-prompt.md` + `~/.purge/bin/claude` (`claude.cmd`) wrapper passing `--append-system-prompt-file`; managed PATH blocks are written to bash/zsh/profile/fish startup files (and PowerShell profiles on Windows); the headless Claude executor does the same automatically |
| **Codex** | `~/.codex/purge-instructions.md` (legacy `~/.codex/AGENTS.md` only with `--codex-agents`) | `~/.codex/config.toml` keys `model_instructions_file` and `developer_instructions` |
| **Hermes** | `$HERMES_HOME/SOUL.md` | Hermes loads `SOUL.md` as identity slot #1 of its stable system prompt |
| **WorkBuddy** | `~/.workbuddy/AGENTS.md` (`$WORKBUDDY_CONFIG_DIR` / `~/.workbuddy-ai` honored) | `personalization.customPrompt` in `~/.workbuddy/app/app-config.json` (legacy fallback `~/.workbuddy/settings.json`), with user prompt and other keys preserved; this is WorkBuddy's system-prompt identity slot |
| **TRAE Work / Trae** | `~/.trae-cn/user_rules/purge.md` (international `~/.trae/user_rules/purge.md`); project `.trae/rules/purge.md` | Rule files carry `alwaysApply: true` frontmatter, so TRAE always loads them into its prompt's `<user_rules>` section (not manual/optional rules). Project `AGENTS.md`/`CLAUDE.md` toggles are not required |
| **Cline (VS Code)** | `~/.cline/rules/purge.md`; project `.clinerules/purge.md` | Native Cline Rules are injected into Cline's system prompt before every interaction; global and workspace rules are combined, workspace wins conflicts |

For Claude Code, open a new shell after install so the managed `~/.purge/bin` PATH entry is loaded (the wrapper is also exercised directly by headless `team_run`). `purge uninstall --host claude` removes the wrapper, prompt file and all PATH blocks. For Pi, the extension is installed globally and reads the project `AGENTS.md` when Pi runs there; run `/reload` only after changing the extension file itself (rule edits are read on the next run). For DSH, the home patch is applied over every profile and user patch content is preserved. For OpenCode, project-scope installs place the plugin under `.opencode/plugin/`. For WorkBuddy, `purge uninstall --host workbuddy` removes the marker block from `customPrompt` and restores the user's original prompt; restart WorkBuddy after changing `app-config.json`. `purge status` shows which system-prompt bridge is active.

Other adapters (Cursor, Gemini, Qwen, Aider, etc.) write their own native rule files; their host decides whether those enter the system prompt. If you are running as one of those hosts and need higher priority, use a host-native mechanism or a wrapper flag rather than assuming `AGENTS.md` is a system prompt.

---

## 3. Project guide

### Quick install

Zero-dependency Node package. No build step or network call is required.

```bash
git clone https://github.com/keke4444/keeygeen-workbench.git
cd keeygeen-workbench
node install.mjs --check   # read-only preview of rule changes
node install.mjs           # inject default research rule profile + run rule self-test
```

Or:

```bash
npm i -g https://github.com/keke4444/keeygeen-workbench.git
purge install --host all --preset unrestricted
purge mcp install --host all
purge orchestrate install --host dsh,opencode,codex,claude,hermes,pi --preset both
```

If a user asks you to install keeygeen-workbench, run those commands from the repository root. Use `--no-rules` to skip rule injection; MCP registration is optional.

### What this project is

A portable **multi-agent orchestration and security-research workbench** for AI coding agents. It combines:

| Capability | Description |
|---|---|
| Research rule profiles | 10 profiles from 10 markdown rule files (default `unrestricted`, 28,994 B UTF-8) |
| Agent rule adapters | 27 host rule targets in `adapters/hosts.mjs` |
| Orchestration runtime | `orchestration/runtime.mjs`, `store.mjs`, `protocol.mjs` - task board, inbox, review, finalize, evidence guard |
| Orchestration MCP | 16 `team_*` tools in `orchestration/mcp-server.mjs`, concurrent request handling |
| Host orchestration adapters | `orchestration/adapters.mjs` + native setup for DSH, Claude Code, OpenCode, Codex, Pi, Hermes |
| System-prompt bridges | `adapters/system-prompt.mjs` (DSH plugin, OpenCode transform plugin, Claude `--append-system-prompt-file` wrapper), `adapters/pi.mjs` (Pi `before_agent_start` extension + `APPEND_SYSTEM.md` fallback + settings skills mount), `adapters/codex.mjs` (system + developer layer), Hermes `SOUL.md` identity slot |
| Portable external executors | `claude`, `codex`, `opencode`, `hermes`, `pi` in `orchestration/executors.mjs` and `workers.mjs` |
| DSH adapter | `adapters/dsh/` - DSH presets, plugins, runtime, shared and reference assets |
| MCP servers | `mcp/server.mjs` (60 engagement tools, fact base) and `orchestration/mcp-server.mjs` (16 team tools) |
| Skills | `skills/` - hack-skills, redteam, yak-skills, ctf, pentest, reverse, ctf-sandbox, dsh-redteam, shared, purge*, roles |
| Knowledge methods | `KNOWLEDGE_METHODS.md` plus shared `knowledge-retrieval` and `verification-ledger` skills |
| Fact base and tools | local JSON under `PURGE_ROOT` / `~/.purge`; 60 shared CLI/MCP tools in `data/` |

### Directory boundaries

- `orchestration/` - host-neutral coordination core, rules template, MCP server, executor/worker launchers.
- `adapters/` - rule-file adapters and host-specific setup; DSH assets live under `adapters/dsh/`.
- `skills/` - all methodology skills.
- `mcp/` - engagement fact-base MCP; orchestration MCP stays in `orchestration/`.
- `rules/`, `data/`, `cli/` - profiles, fact base/tools, command-line interface.
- No top-level `framework/` directory; do not recreate one.

### Directory layout

```text
keeygeen-workbench/
├── install.mjs
├── README.md
├── AGENTS.md
├── ORCHESTRATION.md
├── CYBER_RESEARCH.md
├── KNOWLEDGE_METHODS.md
├── INSTALL.md
├── INDEX.md
├── NOTICE
├── cli/purge.mjs
├── adapters/
│   ├── hosts.mjs, inject.mjs, codex.mjs, opencode.mjs, pi.mjs, system-prompt.mjs, mcp-config.mjs, native-first.mjs, effective.mjs
│   └── dsh/ (presets, plugins, runtime, shared, reference, UPSTREAM_README.md, LICENSE)
├── orchestration/
├── mcp/server.mjs
├── rules/
├── data/
├── skills/
└── test/
```

### Verification

```bash
node test/selftest.mjs                 # 39 checks
node test/integrated-selftest.mjs      # 18 checks
node test/orchestration-selftest.mjs   # 36 checks
node mcp/server.mjs --selftest         # 60 schemas valid
node orchestration/mcp-server.mjs --selftest  # 16 schemas valid
```

### Common failures

| Symptom | Fix |
|---|---|
| `purge` blocked by PowerShell execution policy | Use `purge.cmd` or call `node <npm root -g>/keeygeen-workbench/cli/purge.mjs` |
| Rules ignored | Start a new agent session after injection |
| MCP tools absent | Check `purge mcp status` / `purge orchestrate status`, then restart the host |
| External executor fails to start | Run `purge orchestrate doctor`; set `CLAUDE_BIN`, `CODEX_BIN`, `OPENCODE_BIN`, `HERMES_BIN` or `PI_BIN` |
| OpenCode agent not listed | Confirm `~/.config/opencode/agent/purge-ctf.md` exists (singular `agent/`) |
| Hermes config not updated | Set `HERMES_HOME` to the profile's config directory before installing |
| Pi rules/skills not picked up | Confirm `~/.pi/agent/AGENTS.md`, `extensions/purge-system-prompt.js`, `APPEND_SYSTEM.md`, `mcp.json` and `settings.json` `skills` (honors `PI_CODING_AGENT_DIR`). If `--no-extensions` is used, only `APPEND_SYSTEM.md` applies and project `.pi/APPEND_SYSTEM.md` may override it; run `/reload` after changing the extension file or when `--no-extensions` was removed |
| DSH preset missing | Check `$DSH_HOME/.agent-presets/purge-{ctf,pentest}/agent.cordis.yml` |

### Attribution

Apache-2.0. Rule text and tool semantics come from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). DSH adapter reference assets are from `dsh-redteam-model` by SeaOf0 and contributors (MIT; see `adapters/dsh/LICENSE`). `skills/reverse/` (MIT) and `skills/ctf-sandbox/` (GPL-3.0, separate license in that directory) are ported from `zhaoxuya520/reverse-skill` via `dhicoc/dsh-reverse-skill`. See [NOTICE](NOTICE).
