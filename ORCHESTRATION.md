# Multi-Agent Orchestration for Security Research

Version 2.0 adds a portable parent/child orchestration layer distilled from the DSH presets extracted from the KeeYGeeN Kali agent container.

The goal is simple: every major host agent should be able to run the same coordination pattern — a root coordinator decomposes the objective, dispatches bounded task contracts, receives results in an inbox, verifies evidence, requests rework and finalizes the report.

---

## 1. What was learned from DSH

The extracted DSH setup uses four complementary mechanisms:

| Mechanism | DSH implementation | Portable equivalent |
|---|---|---|
| Fresh vs inherited child context | `subagent` (spawn) and `subagent_fork` (fork) with `backgroundMode: continuable` | Task contract `context: fresh | fork`; workers claim by id |
| Parent → child dispatch | `workforce_dispatch` with `assignments[]`, `key`, `prompt`, `acceptance[]`, `dependsOn[]`, `executor`, `context` | `team_dispatch` with the same contract |
| Child → parent result | child terminal → `result` → review; completion event/de-duplicated inbox delivery | `team_complete` appends `task.result` to parent inbox; `team_inbox` reads it |
| Parent ↔ child messages | native child `sendMessage`, Teams `send_message`, native backend `steer` / `send` kept as separate channels | `team_send` between ancestor/descendant only; delivered as inbox `message` events |
| Review and rework | `accept` / `rework`; evidence required for `verified_success`; failed/interrupted tasks cannot be accepted | `team_review`; acceptance stays `accepted` when evidence is missing, `verified_success` only with reproducible evidence/artifacts/negative branch |
| Persistent goal / cycles | `native_team_cycle` and `workforce_finalize` gates | `team_finalize` blocks while open/failed tasks remain; `force` explicitly records overrides |
| Cross-harness review | `dsh-product-subagents` launches `claude -p` / `codex exec` headless and traces process output | `executor` field records DSH / Claude / Codex / OpenCode / Hermes / ZCode / native backends; parent can use host CLI subagents with the same board |

The important relationship is:

```text
coordinator (rootId)
   │  team_dispatch(assignments)
   ▼
queued task ──team_claim(workerId)──▶ running child
                                         │
                 team_inbox(parentId) ◀──┤ team_complete → task.result event
                                         │
                 team_send(parent → child) ─▶ child inbox
                                         │
                 team_review(accept|rework) ─▶ task.review / review.rework event
                                         ▼
                                   team_finalize
```

A parent never reads a child's private reasoning as an acceptance signal. It consumes a bounded result envelope containing the summary, evidence, artifacts and result signals. Child results remain in `awaiting_review` until the parent accepts or requests rework.

---

## 2. Quick start (CLI)

```bash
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
      "executor": "host",
      "context": "fresh"
    },
    {
      "key": "review",
      "title": "Independent evidence review",
      "prompt": "Review the recon evidence and list gaps before validation.",
      "acceptance": ["each finding has reproducible evidence or is marked unknown"],
      "executor": "host",
      "context": "fresh",
      "dependsOn": ["recon"]
    }
  ]
}
JSON
purge team dispatch <rootId> --file assignments.json

# 3. Workers pull work and submit results
purge team next
purge team claim <workerId> --task <taskId>
purge team complete <taskId> --file result.json

# 4. Parent receives, reviews and finalizes
purge team inbox <rootId>
purge team review <taskId> --reviewer <rootId> --disposition accept --note "evidence verified"
purge team finalize <rootId> --file summary.json
```

The CLI and MCP server share the same board at `<PURGE_ROOT>/orchestration/state.json` (default `~/.purge/orchestration`). A coordinator in DSH can therefore read results from a worker launched in Claude Code, Codex, OpenCode, ZCode or Hermes.

---

## 3. MCP server

`orchestration/mcp-server.mjs` exposes 14 tools over JSON-RPC 2.0 stdio:

| Tool | Purpose |
|---|---|
| `team_open` | Create team + root coordinator task |
| `team_status` | Counts, capacity, unresolved ids and task list |
| `team_dispatch` | Create 1–32 child contracts with dependencies |
| `team_claim` | Atomically claim a queued/rework task, check capacity and dependencies |
| `team_heartbeat` | Update heartbeat and progress note |
| `team_complete` | Validate output, extract artifact/evidence/negative/platform signals, transition to `awaiting_review`, emit `task.result` |
| `team_fail` | Record failure and emit `task.failed` |
| `team_inbox` | Read `task.result`, `task.failed`, `message`, `review.rework`; cursor + unread filter |
| `team_send` | Parent ↔ descendant messages only |
| `team_review` | Accept (verified or unverified) or rework |
| `team_cancel` | Cancel an open child task |
| `team_finalize` | Gate final delivery; blocks on unresolved tasks unless `force=true` |
| `team_adapters` | List host adapter capabilities |
| `team_runtime_info` | Protocol version, tool names and statuses |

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

---

## 4. Task and result contracts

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
queued → running → awaiting_review → verified_success
                                    ├→ verified_negative
                                    └→ accepted (unverified)
                 └→ needs_rework → running
running → failed / cancelled
```

Dependencies use batch-local `key` names; cycles, unknown dependencies, duplicate keys, excessive depth and over-capacity claims are rejected.

---

## 5. Host adapters

Install orchestration support for the main host agents:

```bash
purge orchestrate install \
  --host dsh,opencode,zcode,codex,claude,hermes \
  --preset both
```

| Host | Rule target | Orchestration transport | Native subagent path |
|---|---|---|---|
| DSH | `~/.dsh/AGENTS.md` | native presets + MCP | `subagent`, `subagent_fork`, `workflow`, `ralph`, cross-CLI review providers |
| OpenCode | `~/.config/opencode/AGENTS.md` | MCP (`opencode.json`) + CLI | host task/subagent tools |
| ZCode | `~/.zcode/AGENTS.md` | CLI bridge + MCP snippet | SessionStart hook / host delegation |
| Codex | `~/.codex/AGENTS.md` | MCP (`~/.codex/config.toml`) + CLI | `codex exec` / subagent provider |
| Claude Code | `~/.claude/CLAUDE.md` | MCP (`~/.claude.json`) + CLI | Task/Agent tool, `claude -p` |
| Hermes | `$HERMES_HOME/SOUL.md` | CLI bridge + MCP snippet | host delegated tasks |
| Cursor / Gemini / generic | host rule file | MCP + CLI bridge | host delegation |

Install is idempotent and backs up each rule file. The orchestration block is wrapped in `<!-- purge-orchestration:begin -->` / `<!-- purge-orchestration:end -->`, independent from the purge rule block.

Inspect installed state:

```bash
purge orchestrate status
purge orchestrate adapters
```

Uninstall:

```bash
purge orchestrate uninstall --host dsh,opencode,zcode,codex,claude,hermes
```

---

## 6. DSH native presets

Two presets extracted from the KeeYGeeN container are installed into `$DSH_HOME/.agent-presets/`:

| Preset id | Display name | Purpose |
|---|---|---|
| `keeygeen-ctf` | 【KeeYGeeN】KeeYGeeN CTF Agent | Challenge identification, hypothesis loop, evidence traceability, flag verification and write-up generation |
| `keeygeen-pentest` | 【KeeYGeeN】全自动综合渗透 | Decision-tree reasoning, autonomous execution, parallel multi-agent scheduling, Kali MCP and purge fact base |

Each preset provides:

- `preset.yml` — id, display name, description, order;
- `agent.cordis.yml` — persona, tools, skills, planning, compaction, delegation (`subagent`/`subagent_fork`/workflow/ralph), MCP clients (`purge`, `orchestration`, plus optional `mcp-kali-server`).

The installed presets are rendered with local paths for:

- `__NODE_BIN__` → current Node executable;
- `__PURGE_ROOT__` → repository root;
- `__PURGE_DATA__` → purge data root;
- `__DSH_HOME__` → DSH home.

The portable DSH presets mount both `purge` (`mcp/server.mjs`) and `orchestration` (`orchestration/mcp-server.mjs`). The original two preset definitions and full host patch reference remain under `framework/dsh/presets/` and `framework/dsh/cordis.reference.yml`.

---

## 7. Complete runnable example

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

Run the regression suite:

```bash
node test/orchestration-selftest.mjs
```
