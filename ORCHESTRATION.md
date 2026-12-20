# Multi-Agent Orchestration

`orchestration/` is the host-neutral core of keeygeen-workbench. It defines one parent/child task-board protocol, then lets each host adapter apply its own native child-agent mechanism.

The rule is simple: **one method, different host execution**. DSH is DSH, Claude Code uses Task/Agent, OpenCode uses subagents, Codex uses `codex exec`, Pi uses `pi --mode json` workers, Hermes uses `delegate_task`. Do not ask one host to imitate another.

---

## 1. Core mechanics

| Mechanism | Behaviour |
|---|---|
| Parent / child task board | Root coordinator (`depth 0`) dispatches child tasks; every task carries a prompt, acceptance criteria, executor, context mode, status and history |
| `fresh` vs `fork` | `fresh` creates an independent child; `fork` inherits parent context/session only when needed |
| `dependsOn` | Batch-local `key` dependencies; dependent tasks are blocked until the prerequisite is accepted |
| Concurrency / depth | Default `maxConcurrent=4`, `maxDepth=3`; root does not consume a child slot; cycles, duplicate keys, unknown dependencies and excessive depth are rejected |
| Claim / heartbeat / complete / fail | Atomic claim with capacity/dependency checks; heartbeat note for long jobs; complete transitions to `awaiting_review`; fail emits `task.failed` |
| Parent inbox | Child terminal states and messages produce events (`task.result`, `task.failed`, `message`, `review.rework`) with a cursor |
| Child inbox | A child reads parent guidance and rework notices at its own task id |
| Messaging | `team_send` is restricted to ancestor/descendant pairs |
| Review | `accept` or `rework`; rework returns the task to `needs_rework` and notifies the child |
| Result grading | `verified_success`, `verified_negative`, `accepted` (unverified), `needs_rework` |
| Evidence parsing | `artifact:<path> sha256:<64-hex>`, `evidence:<ref>`, `negative:<branch>`, `platform:{JSON}` |
| Finalize gate | Blocks while queued, running, awaiting-review, needs-rework or failed tasks remain; `force` records an override |

### State flow

```text
queued -> running -> awaiting_review -> verified_success
                                    -> verified_negative
                                    -> accepted (unverified)
                 -> needs_rework -> running
running -> failed / cancelled
```

A completed process is execution state, not evidence. Only evidence-backed acceptance produces `verified_success` or `verified_negative`.

---

## 2. Task board flow

```text
coordinator (rootId)
   -> team_dispatch(assignments)
   -> queued task --team_claim(workerId)--> running child
                                         |                 team_inbox(parentId) <-- team_complete -> task.result
                                         |                 team_send(parent <-> child) -> inbox message
                                         |                 team_review(accept|rework) -> result / rework event
                                         |                                   team_finalize
   -> external task --team_run--> CLI worker --final text/session--> team_complete or team_fail -> parent inbox
```

### Quick start (CLI)

```bash
# 1. Open a team
purge team open "Assess the lab web application" --preset pentest --adapter dsh

# 2. Dispatch contracts
cat > assignments.json <<'JSON'
{
  "assignments": [
    {
      "key": "recon",
      "prompt": "Map the lab target and collect reachable endpoints.",
      "acceptance": ["asset inventory recorded", "every endpoint has provenance"],
      "executor": "host",
      "context": "fresh"
    },
    {
      "key": "review",
      "prompt": "Review the recon evidence and list gaps before validation.",
      "acceptance": ["each finding has reproducible evidence or is marked unknown"],
      "executor": "claude",
      "context": "fresh",
      "dependsOn": ["recon"]
    }
  ]
}
JSON
purge team dispatch <rootId> --file assignments.json

# 3a. Native host worker claims and completes manually
purge team claim <workerId> --task <taskId>
purge team complete <taskId> --file result.json

# 3b. Or launch an external CLI worker
purge team run <reviewTaskId> --executor claude --cwd ./lab

# 4. Receive, review and finalize
purge team inbox <rootId>
purge team review <reviewTaskId> --reviewer <rootId> --disposition accept --note "evidence checked"
purge team finalize <rootId> --file summary.json
```

The CLI and MCP server share `<PURGE_ROOT>/orchestration/state.json` (default `~/.purge/orchestration`).

---

## 3. MCP server

`orchestration/mcp-server.mjs` exposes 16 tools over JSON-RPC 2.0 stdio. Tool calls are handled concurrently so a long `team_run` does not block inbox/status calls.

| Tool | Purpose |
|---|---|
| `team_open` | Create team + root coordinator |
| `team_status` | Counts, capacity, unresolved ids and task list |
| `team_dispatch` | Create 1-32 child contracts with dependencies and optional metadata |
| `team_claim` | Atomically claim a queued/rework task |
| `team_heartbeat` | Progress note/liveness |
| `team_complete` | Validate output, extract signals, emit `task.result` |
| `team_fail` | Record failure and emit `task.failed` |
| `team_inbox` | Read parent or child inbox with cursor |
| `team_send` | Ancestor/descendant messages |
| `team_review` | Accept or rework |
| `team_cancel` | Cancel an open child task |
| `team_finalize` | Gated final delivery |
| `team_run` | Claim a task, launch an external CLI executor, submit result |
| `team_run_next` | Pick the next dependency-ready external task and run it |
| `team_adapters` | Host capabilities, native methods, executors, detected binaries |
| `team_runtime_info` | Protocol metadata and tool list |

```bash
node orchestration/mcp-server.mjs --selftest
node orchestration/mcp-server.mjs --list
```

Environment:

| Variable | Default | Purpose |
|---|---|---|
| `PURGE_ORCH_ROOT` | `~/.purge/orchestration` | Board state directory |
| `PURGE_ROOT` | `~/.purge` | Shared fact-base data root |
| `CLAUDE_BIN`, `CODEX_BIN`, `OPENCODE_BIN`, `HERMES_BIN`, `PI_BIN` | CLI names | External CLI overrides |

---

## 4. Host-native methods

The core board is host-neutral; the child creation mechanism is not. `purge orchestrate install --host <host>` writes the shared rule block rendered with the host-specific section below.

| Host | Native child creation | External cross-host path | Installed files |
|---|---|---|---|
| **DSH** | Native `subagent` (fresh, continuable), `subagent_fork` (inherited context), `workflow`, `ralph`; optional DSH product-provider rows (`subagent_codex`, `subagent_claude_code`) stay disabled until the local DSH install provides them | `team_dispatch` + `team_run` with executor `claude`, `codex`, `opencode`, `hermes` or `pi` | Presets `purge-ctf` / `purge-pentest` from `adapters/dsh/presets/` into `$DSH_HOME/.agent-presets/`; both mount `purge` and `orchestration` MCP |
| **Claude Code** | Task/Agent tool; installed custom types `purge-ctf`, `purge-pentest` | `team_run` executor `claude` -> `claude -p --output-format stream-json --verbose`; fork `--resume <id> --fork-session` | `~/.claude/agents/purge-{ctf,pentest}.md`; MCP in `~/.claude.json` |
| **OpenCode** | `task`/subagent tool or `@purge-ctf` / `@purge-pentest`; Markdown agents use `mode: subagent` | `team_run` executor `opencode` -> `opencode run --format json --auto ...`; fork `--session <id> --fork` | `~/.config/opencode/agent/purge-{ctf,pentest}.md` (singular `agent/` is loaded by CLI 1.19.6); MCP in `opencode.json` |
| **Codex** | `codex exec` worker; native multi-agent flags are feature-gated in current CLI | `codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>`; fork `codex exec fork <id> -` (sandbox via `-c sandbox_mode=...`, no `-C`) | MCP in `~/.codex/config.toml`; rule block in `~/.codex/AGENTS.md` |
| **Pi** | Pi 1.x has no in-session subagent tool; children run as `pi --mode json` worker processes (fresh) or `pi --fork <session>` (inherited context) through the portable board | `team_run` executor `pi` -> `pi --mode json [--model <model>] [--fork <id>]` with the prompt on stdin | Rule block in `~/.pi/agent/AGENTS.md`; `before_agent_start` extension `~/.pi/agent/extensions/purge-system-prompt.js`; `~/.pi/agent/APPEND_SYSTEM.md` fallback; `purge` / `purge-orchestration` in `~/.pi/agent/mcp.json`; repository `skills/` mounted in `~/.pi/agent/settings.json` |
| **Hermes** | `delegate_task` toolset (fresh isolated children, batch `tasks[]`, default 3 concurrent, default max depth 1) | `hermes chat --query-file - -Q --yolo` with the prompt on stdin; resume `--resume <id>`; worktree `--worktree`; no context fork | `mcp_servers.purge-orchestration` in `$HERMES_HOME/config.yaml`; rule block in `$HERMES_HOME/SOUL.md` |
| **ZCode** (optional) | Documented Task/Agent subagents, not installed by this pass | CLI bridge `purge team ...` | Rule block, MCP snippet |

Install and inspect:

```bash
purge orchestrate adapters
purge orchestrate doctor
purge orchestrate install --host dsh,opencode,codex,claude,hermes,pi --preset both
purge orchestrate status
purge orchestrate uninstall --host dsh,opencode,codex,claude,hermes,pi
```

The rule block is wrapped in `<!-- purge-orchestration:begin -->` / `<!-- purge-orchestration:end -->`, independent from the purge rule block. Install is idempotent and backs up changed files. Native agent files are tracked in the manifest and removed on uninstall. Hermes `config.yaml` is edited in place while preserving other `mcp_servers` entries. Pi `settings.json` keeps unrelated settings and user skills; uninstall removes only the repository skills entry. Pi orchestration install also ensures the `before_agent_start` extension exists; `purge install --host pi` owns the `APPEND_SYSTEM.md` fallback and its uninstall removes the extension.

---

## 5. Portable external executors

`orchestration/executors.mjs` builds and runs real headless commands for five host CLIs. `orchestration/workers.mjs` claims a task, launches the executor, stores the child `sessionId` and settles the task.

| Executor | Fresh invocation | Fork / resume | Output and session capture |
|---|---|---|---|
| `claude` | `claude -p --output-format stream-json --verbose` (prompt stdin) | `--resume <id> --fork-session` | Last NDJSON `type:"result"` `.result`; `result.session_id` |
| `codex` | `codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>` (prompt stdin) | `codex exec fork <id> -` | `-o` file (fallback JSONL `agent_message`); `thread.started.thread_id` |
| `opencode` | `opencode run --format json --auto [--agent <name>]` with prompt on stdin | `--session <id> --fork` | JSON `part.text` chunks joined; `sessionID` |
| `hermes` | `hermes chat --query-file - -Q --yolo` with prompt on stdin | `--resume <id>` (optional `--worktree`); no fork | stdout final text; stderr `session_id: <id>` |
| `pi` | `pi --mode json [--model <model>]` with prompt on stdin | `--fork <session id>`; `--no-session` for ephemeral runs | JSONL: `session` header `id`; final assistant text from `message_end` / `turn_end` / `agent_end` |

Notes:

- `hermes chat --query-file - -Q --oneshot` is the minimal one-shot form; `--oneshot` is only used when `oneshot:true` and no resume/worktree/maxTurns options are set.
- `codex exec fork`/`resume` reject `--sandbox` and `-C`; the launcher spawns in `cwd` and passes `-c sandbox_mode="<mode>"`.
- `autoApprove:false` disables OpenCode `--auto` and Hermes `--yolo`; Claude only skips permissions when `autoApprove:true`; Codex uses the selected sandbox mode.
- Extra fixed args: `PURGE_CLAUDE_ARGS`, `PURGE_CODEX_ARGS`, `PURGE_OPENCODE_ARGS`, `PURGE_HERMES_ARGS`, `PURGE_PI_ARGS`.
- Pi uses `--mode json` (non-interactive) with the prompt on stdin; `--fork <session>` inherits context, `--model` / `--provider` / `--thinking` can be passed through options or args.
- Prompts for every external executor are delivered on stdin, never in process arguments. Executor traces are disabled by default; passing `traceDir` (or `trace:true`) opts in to redacted NDJSON traces with private permissions and retention cleanup.
- On Windows, npm-installed `.cmd`/`.bat` CLI shims are invoked through `cmd.exe /d /s /c` with quoted arguments; prompts still travel only over stdin.

Failures and timeouts:

- non-zero exit -> `ok:false` with stderr/stdout tail; task fails and parent receives `task.failed`;
- timeout -> `SIGTERM`, then `SIGKILL` after 5 seconds; `executor timed out after Nms`;
- missing binary -> structured spawn error; task fails recoverably;
- empty/short output -> board rejects with `INVALID_OUTPUT`; worker records `result rejected: ...`.

Fork context uses the parent task's stored `sessionId` or `metadata.parentSessionId`. Each child stores its own returned `sessionId` for further forks.

---

## 6. Result contract and grading

Every child result should include applicable lines:

```text
artifact:<path> sha256:<64-hex>
evidence:<reproducible reference>
negative:<reproducible ruled-out branch>
platform:{raw platform receipt JSON}
```

- Empty output, output under 16 characters, raw tool-call JSON and DSML-like markup are rejected.
- Artifact SHA-256 values must be 64 lowercase hex characters.
- `accept` yields `verified_success` / `verified_negative` only with evidence, hashed artifacts, negative branch or platform receipt; otherwise `accepted` (unverified).
- `team_finalize` refuses while open/failed tasks remain unless `force:true`.

---

## 7. Runnable examples

### 7.1 Native board + host worker

```javascript
import { TeamRuntime } from './orchestration/index.mjs';

const rt = new TeamRuntime({ root: '/tmp/research-board' });
const { team } = rt.openTeam({ objective: 'Assess the lab target', preset: 'pentest', adapter: 'dsh', maxConcurrent: 3 });

const { tasks: [recon, verify] } = rt.dispatch(team.id, {
  assignments: [
    { key: 'recon', prompt: 'Map the lab target', acceptance: ['asset inventory with provenance'] },
    { key: 'verify', prompt: 'Verify the candidate finding', acceptance: ['reproducible request/response'], dependsOn: ['recon'] },
  ],
});

rt.claim(recon.id);
rt.complete(recon.id, {
  workerId: recon.id,
  summary: 'Mapped the target. Every asset has source provenance.\nevidence:assets.md#provenance',
  evidence: ['assets.md#provenance'],
});
rt.review(recon.id, { reviewerId: team.id, disposition: 'accept', note: 'inventory checked' });

const inbox = rt.inbox(team.id);
if (!inbox.events.some((e) => e.type === 'task.result' && e.taskId === recon.id)) throw new Error('missing result event');

rt.claim(verify.id);
rt.complete(verify.id, {
  workerId: verify.id,
  summary: 'Finding verified twice with independent requests.\nevidence:evidence-index.md#E1\nnegative:stale-cache path ruled out',
  evidence: ['evidence-index.md#E1'],
});
rt.review(verify.id, { reviewerId: team.id, disposition: 'accept' });
rt.finalize(team.id, { summary: 'Final assessment report ready', evidence: ['report.md'] });
```

### 7.2 External Claude Code worker

```javascript
import { TeamRuntime, runTask } from './orchestration/index.mjs';

const rt = new TeamRuntime({ root: '/tmp/research-board' });
const { team } = rt.openTeam({ objective: 'External worker demo', preset: 'pentest', adapter: 'claude', maxConcurrent: 2 });
const { tasks: [task] } = rt.dispatch(team.id, {
  assignments: [{
    key: 'recon',
    prompt: 'Map the lab host and record reproducible evidence.',
    acceptance: ['asset inventory with provenance'],
    executor: 'claude',
    cwd: '/tmp/lab',
  }],
});

const result = await runTask(rt, task.id, { cwd: '/tmp/lab', model: 'sonnet', agent: 'purge-pentest', timeoutMs: 900000 });
if (!result.ok) throw new Error(result.run.error);
const accepted = rt.review(task.id, { reviewerId: team.id, disposition: 'accept' });
console.log(accepted.status, accepted.sessionId);
```

### 7.3 Forking a previous external session

```javascript
const { tasks: [followUp] } = rt.dispatch(team.id, {
  assignments: [{
    key: 'follow-up',
    prompt: 'Re-check only the authentication branch from the previous session.',
    acceptance: ['new independent evidence'],
    executor: 'claude',
    context: 'fork',
    metadata: { parentSessionId: accepted.sessionId },
  }],
});
await runTask(rt, followUp.id, { cwd: '/tmp/lab', timeoutMs: 900000 });
```

The builder turns this into `claude -p ... --resume <parentSessionId> --fork-session`; Codex uses `codex exec fork <id> -`; OpenCode uses `opencode run ... --session <id> --fork`; Pi uses `pi --mode json --fork <id>`; Hermes resumes with `hermes chat --query-file - -Q --resume <id>` (no context fork). Prompts are passed on stdin for all five.

---

## 8. DSH adapter

DSH-specific assets are kept under `adapters/dsh/`, not in a top-level framework:

- `presets/purge-ctf/` - CTF coordinator preset;
- `presets/purge-pentest/` - full-chain assessment coordinator preset;
- `plugins/` - 17 DSH security-research plugins;
- `runtime/native-orchestration-runtime/` - DSH native multi-agent runtime reference;
- `shared/` - DSH shared cooperation/review skills;
- `reference/` - sanitized `cordis.reference.yml` host patch reference;
- `UPSTREAM_README.md`, `LICENSE` - upstream notice and MIT license.

Presets are rendered with local paths (`__NODE_BIN__`, `__PURGE_ROOT__`, `__PURGE_DATA__`, `__DSH_HOME__`). Both mount `purge` and `orchestration` MCP and configure `subagent`, `subagent_fork`, `workflow` and `ralph`. No Kali-specific external agent MCPs or host bridges are required.

---

## 9. Verification and limits

- External CLIs must be installed and authenticated by the host user; `purge orchestrate doctor` probes binaries only.
- Missing evidence stays `accepted` (unverified), never `verified_success`.
- Pi 1.x has no in-session subagent tool; external `pi --mode json` workers support fresh and `--fork` context modes with the prompt on stdin.
- Hermes `delegate_task` starts fresh children; resuming an external Hermes worker is supported, context forking is not.
- Codex native multi-agent flags are feature-gated; use the `codex exec` worker path.
- ZCode remains an optional compatibility adapter.
- Run `node test/orchestration-selftest.mjs` (36 checks).
