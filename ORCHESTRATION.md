# Multi-Agent Orchestration for Security Research

Version 2.1 turns the portable parent/child orchestration layer into **executable host adapters**: each supported host gets its own native child-agent setup where the host supports it, and the shared board can launch real external agents, capture their session identity and final text, and settle the task automatically.

The core pattern stays the same: a root coordinator decomposes the objective, dispatches bounded task contracts, receives results in an inbox, verifies evidence, requests rework and finalizes the report.

---

## 1. What was learned from DSH

| Mechanism | DSH implementation | Portable equivalent |
|---|---|---|
| Fresh vs inherited child context | `subagent` (spawn) and `subagent_fork` (fork) with `backgroundMode: continuable`; `subagent_codex` / `subagent_claude_code` product providers | Task contract `context: fresh \| fork`; `team_run` fresh launch or fork/resume launch |
| Parent -> child dispatch | `workforce_dispatch` with `assignments[]`, `key`, `prompt`, `acceptance[]`, `dependsOn[]`, `executor`, `context` | `team_dispatch` with the same contract |
| Child -> parent result | child terminal -> `result` -> review; completion event / de-duplicated inbox delivery | `team_complete` (or `team_run`) appends `task.result` to parent inbox; `team_inbox` reads it |
| Parent <-> child messages | native child `sendMessage`, Teams `send_message`, native backend `steer` / `send` kept as separate channels | `team_send` between ancestor/descendant only; delivered as inbox `message` events |
| Review and rework | `accept` / `rework`; evidence required for `verified_success`; failed/interrupted tasks cannot be accepted | `team_review`; acceptance stays `accepted` when evidence is missing, `verified_success` only with reproducible evidence/artifacts/negative branch |
| Persistent goal / cycles | `native_team_cycle` and `workforce_finalize` gates | `team_finalize` blocks while open/failed tasks remain; `force` explicitly records overrides |
| Cross-harness execution | `dsh-product-subagents` spawns `claude -p` / `codex exec` headless and traces output | `orchestration/executors.mjs` reproduces those commands and adds OpenCode, Hermes and the three DSH native backends |
| DSH three native external agents | `keeygeen-pentest-mcp` -> host bridge -> KeeYGeeN HTTP `:8000`, PentestGPT/PentestAgent CLI runners `:8085` | DSH preset mounts `mcp-keeygeen-pentest`; portable executors call KeeYGeeN HTTP directly and PentestGPT/PentestAgent via CLI or HTTP `:8085` runner |

The relationship stays:

```text
coordinator (rootId)
   -> team_dispatch(assignments)
   -> queued task --team_claim(workerId)--> running child
                                         |                 team_inbox(parentId) <-- team_complete -> task.result event
                                         |                 team_send(parent -> child) -> child inbox
                                         |                 team_review(accept|rework) -> task.review / review.rework event
                                         |                                   team_finalize
   -> external task --team_run--> real CLI/HTTP agent --stdout/final file--> team_complete / team_fail -> parent inbox
```

A parent never reads a child's private reasoning as an acceptance signal. It consumes a bounded result envelope containing the summary, evidence, artifacts and result signals. Child results remain in `awaiting_review` until the parent accepts or requests rework.

---

## 2. Host-native child creation and external invocation

The mandatory host set is **DSH, OpenCode, Codex, Claude Code and Hermes**. ZCode remains an optional compatibility adapter. Every mandatory host gets rule guidance, MCP access where supported, a real native-child path and the shared external-executor launchers.

| Host | Native child creation | External agent invocation |
|---|---|---|
| **DSH** | Presets mount `subagent` (fresh, continuable), `subagent_fork` (inherited context), `workflow`, `ralph`, and product providers `claude-code` / `codex`. Coordinators call `subagent` for fresh work and `subagent_fork` only when inherited context is required. | The pentest preset mounts `keeygeen-pentest-mcp` (server name `keeygeen`) for `pentest_ask/dispatch/status/result/stop` across KeeYGeeN, PentestGPT, PentestAgent, `duo` and `trio`; `team_run` can also launch any of the seven portable executors. |
| **Claude Code** | Primary Claude Code uses the Task/Agent tool. Install writes `~/.claude/agents/keeygeen-ctf.md` and `~/.claude/agents/keeygeen-pentest.md` (project scope: `.claude/agents/`), each with YAML frontmatter `name` and `description` and the role prompt. Ask the primary to use those subagent types or the general subagent. | `team_run` executor `claude` runs `claude -p --output-format stream-json --verbose [--model ...] [--agent ...]`, prompt on stdin; extracts the last `result` event and `session_id`; fork uses `--resume <id> --fork-session`. Same command shape as DSH `dsh-product-subagents`. |
| **OpenCode** | OpenCode creates child sessions through its `task`/subagent tool (or `@mention`). Install writes `~/.config/opencode/agent/keeygeen-ctf.md` and `keeygeen-pentest.md` with `mode: subagent` (project scope: `.opencode/agent/`). **The singular `agent/` directory is the one loaded by OpenCode CLI 1.19.6**; the plural `agents/` directory was not discovered in the container probe. | `team_run` executor `opencode` runs `opencode run --format json --auto [--agent <name>] [--model ...] -- <prompt>`; JSON event `part.text` chunks are joined and `sessionID` is captured; fork uses `--session <id> --fork`. Disable auto-approval with `autoApprove:false` or `PURGE_OPENCODE_AUTO=0`. |
| **Codex** | Codex CLI 0.177 exposes an agent/session command center; its multi-agent flags are feature-gated (`multi_agent` deprecated, `multi_agent_v2` not stable). The reliable provider is `team_run` executor `codex`, equivalent to DSH `subagent_codex`. | Fresh: `codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>` with prompt on stdin, final text from `-o`, thread id from JSONL `thread.started`. Fork: `codex exec fork <sessionId> -`; **fork/resume reject `--sandbox` and `-C`**, so the launcher spawns in `cwd` and passes `-c sandbox_mode="<mode>"`. |
| **Hermes** | In-session `delegate_task` toolset spawns isolated child AIAgents with fresh conversations and their own terminal sessions. It accepts `goal` or a `tasks:[...]` batch; default 3 concurrent, `delegation.max_spawn_depth=1` (clamped 1-3); only the final summary returns to the parent. A task may set `acp_command` to run an external ACP agent as a child. There is no context-fork mode. | `team_run` executor `hermes` runs `hermes chat -q <prompt> -Q --yolo [-m model] [--provider ...] [--resume <sessionId>] [--worktree] [--max-turns N]`. Final text is stdout; `session_id: <id>` is parsed from stderr. `hermes -z <prompt>` is available via `oneshot:true` when no resume/worktree is needed, but `-z` ignores resume/worktree flags in oneshot.py. |
| **ZCode** (optional) | Documented Task/Agent subagents and `~/.zcode/agents/*.md`, not installed by this pass. | Rule block + CLI bridge `purge team dispatch/run`; no dedicated ZCode executor. |

### Shared CLI invocation table

| Executor | Fresh invocation | Fork / resume |
|---|---|---|
| `claude` | `claude -p --output-format stream-json --verbose` (stdin prompt) | `--resume <id> --fork-session` |
| `codex` | `codex exec --json --skip-git-repo-check --sandbox workspace-write -C <cwd> -o <file>` (stdin prompt) | `codex exec fork <id> -` |
| `opencode` | `opencode run --format json --auto [--agent <name>] -- <prompt>` | `--session <id> --fork` |
| `hermes` | `hermes chat -q <prompt> -Q --yolo` | `--resume <id>` (optionally `--worktree`); no fork |
| `keeygeen` | `POST /api/chat {conversation_id,message,model_mode}`; poll `/api/conversations` while background | Reuse `conversation_id` |
| `pentestgpt` | `pentestgpt --goal <prompt> --target <target>` | Pass `--resume` (CLI) |
| `pentestagent` | `pentestagent run --target <target> [--max-loops N] <task>` | Not supported by the CLI |

Binary overrides: `CLAUDE_BIN`, `CODEX_BIN`, `OPENCODE_BIN`, `HERMES_BIN`, `PENTESTGPT_BIN`, `PENTESTAGENT_BIN`. Extra fixed arguments per executor: `PURGE_CLAUDE_ARGS`, `PURGE_CODEX_ARGS`, `PURGE_OPENCODE_ARGS`, `PURGE_HERMES_ARGS`, `PURGE_PENTESTGPT_ARGS`, `PURGE_PENTESTAGENT_ARGS`.

---

## 3. Quick start (CLI)

```bash
# 0. Probe available external agents and install host adapters
purge orchestrate doctor
purge orchestrate install --host dsh,opencode,codex,claude,hermes --preset both

# 1. Create a team and root coordinator
purge team open "Assess the lab web application" --preset pentest --adapter dsh

# 2. Dispatch task contracts
cat > assignments.json <<'JSON'
{
  "assignments": [
    {
      "key": "recon",
      "title": "Surface discovery",
      "prompt": "Map the lab target and collect reachable endpoints.",
      "acceptance": ["asset inventory recorded", "every endpoint has provenance"],
      "executor": "claude",
      "context": "fresh",
      "cwd": "./lab"
    },
    {
      "key": "review",
      "title": "Independent evidence review",
      "prompt": "Review the recon evidence and list gaps before validation.",
      "acceptance": ["each finding has reproducible evidence or is marked unknown"],
      "executor": "codex",
      "context": "fresh",
      "dependsOn": ["recon"]
    }
  ]
}
JSON
purge team dispatch <rootId> --file assignments.json

# 3a. Launch an external agent for one task (claim + run + submit)
purge team run <taskId> --executor claude --cwd ./lab --timeout 900000

# 3b. Or pull the next queued external task for an executor
purge team run-next --executor codex

# 3c. Native/host workers instead claim and submit manually
purge team next
purge team claim <workerId> --task <taskId>
purge team complete <taskId> --file result.json

# 4. Parent receives, reviews and finalizes
purge team inbox <rootId>
purge team review <taskId> --reviewer <rootId> --disposition accept --note "evidence verified"
purge team finalize <rootId> --file summary.json
```

The CLI and MCP server share the same board at `<PURGE_ROOT>/orchestration/state.json` (default `~/.purge/orchestration`). A coordinator in DSH can therefore read results from a worker launched in Claude Code, Codex, OpenCode or Hermes and vice versa.

For `pentestgpt` / `pentestagent`, put the target in task metadata:

```json
{
  "key": "web",
  "prompt": "Enumerate the lab web application and verify findings.",
  "acceptance": ["findings have request/response evidence"],
  "executor": "pentestgpt",
  "metadata": { "target": "http://10.0.0.5:8080" }
}
```

Add `"transport": "http"` to `team_run` (or `--transport http`) to use the DSH HTTP runner at `http://127.0.0.1:8085` instead of the CLI wrapper. The runner accepts at most 800 characters per prompt; set `metadata.httpPrompt` to a short operator prompt when the full task contract is longer.

---

## 4. MCP server

`orchestration/mcp-server.mjs` exposes 16 tools over JSON-RPC 2.0 stdio. Tool calls are handled **concurrently**, so a long `team_run` does not block `team_inbox`, `team_status` or other external workers.

| Tool | Purpose |
|---|---|
| `team_open` | Create team + root coordinator task |
| `team_status` | Counts, capacity, unresolved ids and task list |
| `team_dispatch` | Create 1-32 child contracts with dependencies and optional metadata |
| `team_claim` | Atomically claim a queued/rework task, check capacity and dependencies |
| `team_heartbeat` | Update heartbeat and progress note |
| `team_complete` | Validate output, extract artifact/evidence/negative/platform signals, transition to `awaiting_review`, emit `task.result` |
| `team_fail` | Record failure and emit `task.failed` |
| `team_inbox` | Read `task.result`, `task.failed`, `message`, `review.rework`; cursor + unread filter |
| `team_send` | Parent <-> descendant messages only |
| `team_review` | Accept (verified or unverified) or rework |
| `team_cancel` | Cancel an open child task |
| `team_finalize` | Gate final delivery; blocks on unresolved tasks unless `force=true` |
| `team_run` | Claim a task, launch the configured external agent, submit text/session automatically |
| `team_run_next` | Pick the next dependency-ready external task and run it |
| `team_adapters` | Host capabilities, native methods, executor definitions and detected binaries |
| `team_runtime_info` | Protocol version, tool names, statuses and executor ids |

Run standalone:

```bash
node orchestration/mcp-server.mjs --selftest
node orchestration/mcp-server.mjs --list
```

Environment:

| Variable | Default | Purpose |
|---|---|---|
| `PURGE_ORCH_ROOT` | `~/.purge/orchestration` | Board state directory |
| `PURGE_ROOT` | `~/.purge` | Shared fact-base data root |
| `CLAUDE_BIN` / `CODEX_BIN` / `OPENCODE_BIN` / `HERMES_BIN` | CLI names | External CLI overrides |
| `PENTESTGPT_BIN` / `PENTESTAGENT_BIN` | CLI names | DSH backend wrapper overrides |
| `PURGE_KEEYGEEN_URL` | `http://127.0.0.1:8000` | KeeYGeeN backend |
| `PURGE_PENTEST_RUNNER_URL` | `http://127.0.0.1:8085` | PentestGPT/PentestAgent HTTP runner |
| `PURGE_CODEX_SANDBOX` | `workspace-write` | Codex sandbox mode |
| `PURGE_OPENCODE_AUTO` | `1` | Set `0` to omit `--auto` |

---

## 5. External executor contract

`orchestration/executors.mjs` builds and runs the real command. `orchestration/workers.mjs` connects it to the board.

### Output and session capture

| Executor | Output source | Session identity |
|---|---|---|
| `claude` | Last NDJSON `type:"result"` `.result`; trace saved to `<traceDir>/claude-*.ndjson` | `result.session_id` |
| `codex` | `-o` last-message file (fallback: `item.completed` `agent_message` JSONL event) | `thread.started.thread_id` (or any `thread_id`) |
| `opencode` | JSON event `part.text` chunks joined; `result`/`projection.response` accepted | `sessionID` / `part.sessionID` |
| `hermes` | stdout final response from `-Q`; `-z` also prints only final text | stderr line `session_id: <id>` |
| `keeygeen` | `POST /api/chat` reply; if `/api/conversations` shows `running/pending/queued/solving`, poll until terminal and use the latest assistant message | `conversation_id` |
| `pentestgpt` / `pentestagent` | CLI stdout; HTTP mode polls `/api/tasks/:id` to terminal and extracts `result` / `output` / `summary` / `report` | HTTP task id |

Failure behavior:

- non-zero CLI exit -> `ok:false` with `CLI exited with code N: <stderr/stdout tail>`;
- timeout -> child receives `SIGTERM`, then `SIGKILL` after 5 seconds; task is marked failed with `executor timed out after Nms`;
- missing binary -> structured spawn error; task marked failed and `task.failed` is pushed to the parent inbox;
- empty or shorter-than-16-character output -> board `complete` rejects with `INVALID_OUTPUT`; `runTask` records the task as failed with `result rejected: ...` so the parent can rework it.

`runTask` returns:

```json
{
  "ok": true,
  "taskId": "task-...",
  "executor": "claude",
  "task": { "status": "awaiting_review", "sessionId": "..." },
  "run": { "executor": "claude", "exitCode": 0, "sessionId": "...", "traceFile": "...", "durationMs": 1234 }
}
```

Fork semantics use the parent's captured `sessionId` (or `metadata.parentSessionId` / explicit `parentSessionId` option) when the task contract has `context: "fork"`. After a fresh or forked run, the child task stores its own new `sessionId`, so a second level of fork can continue from it.

---

## 6. Task and result contracts

Every dispatched task is appended with an execution contract covering evidence discipline, failure classification, state separation and required final report lines:

```text
artifact:<path> sha256:<64-hex>
evidence:<reproducible reference>
negative:<reproducible ruled-out branch>
platform:{raw platform receipt JSON}
```

Validation:

- empty output, output shorter than 16 characters, raw tool-call JSON and DSML-like markup are rejected with `INVALID_OUTPUT`;
- artifacts with `sha256` must use 64 hex characters;
- `task.result` results remain `awaiting_review`;
- `team_review(accept)` produces `verified_success` / `verified_negative` only when reproducible evidence, hashed artifacts, negative branches or platform receipts are present; otherwise the task becomes `accepted` (unverified);
- tasks without evidence are visible as `acceptedUnverified` in counts and cannot be presented as verified.

Status flow:

```text
queued -> running -> awaiting_review -> verified_success
                                    -> verified_negative
                                    -> accepted (unverified)
                 -> needs_rework -> running
running -> failed / cancelled
```

Dependencies use batch-local `key` names; cycles, unknown dependencies, duplicate keys, excessive depth and over-capacity claims are rejected.

---

## 7. Host adapters

```bash
purge orchestrate install \
  --host dsh,opencode,codex,claude,hermes \
  --preset both
```

| Host | Rule target | Orchestration transport | Extra files written |
|---|---|---|---|
| DSH | `~/.dsh/AGENTS.md` | Native presets + MCP | `~/.dsh/.agent-presets/keeygeen-ctf/`, `keeygeen-pentest/` (both mount `purge`, `orchestration`, and pentest mounts `mcp-keeygeen-pentest` / `mcp-kali-server`) |
| OpenCode | `~/.config/opencode/AGENTS.md` | MCP in `opencode.json` + CLI | `~/.config/opencode/agent/keeygeen-{ctf,pentest}.md` (or `.opencode/agent/` for project scope) |
| Codex | `~/.codex/AGENTS.md` | MCP in `~/.codex/config.toml` + CLI | no custom agent file; external executors use `codex exec` / `codex exec fork` |
| Claude Code | `~/.claude/CLAUDE.md` | MCP in `~/.claude.json` + CLI | `~/.claude/agents/keeygeen-{ctf,pentest}.md` (or `.claude/agents/` for project scope) |
| Hermes | `$HERMES_HOME/SOUL.md` | Native `mcp_servers` in `$HERMES_HOME/config.yaml` + CLI | adds `mcp_servers.purge-orchestration` while preserving existing servers/config; also writes an MCP snippet for reference |
| ZCode (optional) | `~/.zcode/AGENTS.md` | CLI bridge + MCP snippet | none |
| Cursor / Gemini / generic | host rule file | MCP + CLI bridge | none |

Install is idempotent and backs up each changed rule/config file. The orchestration rule block is wrapped in `<!-- purge-orchestration:begin -->` / `<!-- purge-orchestration:end -->`, independent from the purge rule block. Native agent files are tracked in the manifest and removed on uninstall; Hermes `config.yaml` is edited in place without removing other `mcp_servers` entries.

Inspect installed state:

```bash
purge orchestrate status
purge orchestrate adapters
purge orchestrate doctor
```

Uninstall:

```bash
purge orchestrate uninstall --host dsh,opencode,codex,claude,hermes
```

Hermes note: the container image runs as root with `HERMES_STATE_ROOT=/var/lib/hermes/users`; in that image the effective config is `/var/lib/hermes/users/0/config.yaml`. Set `HERMES_HOME=/var/lib/hermes/users/0` when installing into that profile, or use the default `~/.hermes/config.yaml` on a normal host.

---

## 8. DSH native presets

Two presets extracted from the KeeYGeeN container are installed into `$DSH_HOME/.agent-presets/`:

| Preset id | Purpose |
|---|---|
| `keeygeen-ctf` | Challenge identification, hypothesis loop, evidence traceability, flag verification and write-up generation |
| `keeygeen-pentest` | Decision-tree reasoning, autonomous execution, parallel multi-agent scheduling, three native backends, Kali MCP and purge fact base |

Each preset provides:

- `preset.yml` - id, display name, description, order;
- `agent.cordis.yml` - persona, tools, skills, planning, compaction, delegation, MCP clients.

The `keeygeen-pentest` preset now mounts the three-backend MCP row restored from the reference host patch:

```yaml
- id: mcp-keeygeen-pentest
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: keeygeen
    transport: stdio
    command: __NODE_BIN__
    args:
      - __PURGE_ROOT__/framework/mcp/keeygeen-pentest-mcp/mcp-server.js
      - --url
      - __KEEYGEEN_BRIDGE_URL__
      - --token-file
      - __DSH_HOME__/keeygeen-mcp-token
```

The installed presets are rendered with local paths for:

- `__NODE_BIN__` - current Node executable;
- `__PURGE_ROOT__` - repository root;
- `__PURGE_DATA__` - purge data root;
- `__DSH_HOME__` - DSH home;
- `__KEEYGEEN_BRIDGE_URL__` - host bridge action URL (default `http://127.0.0.1:3102/action`, override with `PURGE_KEEYGEEN_BRIDGE_URL` or `keeygeenBridgeUrl`).

The bridge is the DSH/container host service that holds the loopback bearer token (`$DSH_HOME/keeygeen-mcp-token`) and forwards to KeeYGeeN `:8000`, PentestGPT and PentestAgent `:8085`. If the bridge is not running, the MCP tools return a real bridge/credential error; direct portable executors (`team_run` with `keeygeen`, `pentestgpt`, `pentestagent`) do not need the DSH bridge.

The portable DSH presets mount both `purge` (`mcp/server.mjs`) and `orchestration` (`orchestration/mcp-server.mjs`). The reference host patch remains under `framework/dsh/cordis.reference.yml`.

---

## 9. Complete runnable examples

### 9.1 Native board + host worker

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

### 9.2 External Claude Code worker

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

const result = await runTask(rt, task.id, { cwd: '/tmp/lab', model: 'sonnet', agent: 'keeygeen-pentest', timeoutMs: 900000 });
if (!result.ok) throw new Error(result.run.error);
const accepted = rt.review(task.id, { reviewerId: team.id, disposition: 'accept' });
console.log(accepted.status, accepted.sessionId);
```

### 9.3 Forking a previous external session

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

The builder turns this into `claude -p ... --resume <parentSessionId> --fork-session`. Codex uses `codex exec fork <id> -`; OpenCode uses `opencode run ... --session <id> --fork`; Hermes resumes with `hermes chat -q ... -Q --resume <id>` (no fork). KeeYGeeN reuses the conversation id.

Run the regression suite:

```bash
node test/orchestration-selftest.mjs   # 38 checks
```

---

## 10. Verification and limits

- External CLIs must be installed and authenticated for the host user. `purge orchestrate doctor` only probes binaries/endpoints; it does not authenticate agents.
- PentestGPT may require manual approval in its own backend. The DSH backend contract keeps `pending_approval` as a real state; the portable CLI/HTTP launcher does not auto-approve that approval layer.
- The `:8085` HTTP runner accepts prompts up to 800 characters; use CLI mode or `metadata.httpPrompt` for longer tasks.
- Hermes `delegate_task` children start with fresh context; resuming an external Hermes worker is supported, context forking is not.
- Codex `multi_agent` native flags are feature-gated in CLI 0.177; the stable provider path is `codex exec` / `codex exec fork`.
- ZCode remains an optional compatibility adapter (rules + MCP snippet + CLI bridge) and is not part of the mandatory executable host set.
