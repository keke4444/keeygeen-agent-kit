# Extracted DSH Agent Framework

`framework/` contains the source artifacts extracted from the KeeYGeeN Kali agent container so the research community can study the full multi-agent setup rather than only its documentation. Secrets, credentials, session data, user prompts and local history were intentionally excluded.

## 1. Source inventory

| Path | Source in container | Role |
|---|---|---|
| `framework/dsh/presets/keeygeen-ctf/` | `~/.dsh/profiles/web/cordis.patch.yml` (`preset-keeygeen-ctf`) | CTF solver preset: `preset.yml` + standalone portable `agent.cordis.yml` |
| `framework/dsh/presets/keeygeen-pentest/` | same file (`preset-keeygeen-pentest`) | Full-chain automated pentest coordinator preset |
| `framework/dsh/cordis.reference.yml` | same file, sanitized | Host patch reference showing the two `@deepseek-ai/dsh-agent-preset` inserts, registry order and permission presets |
| `framework/dsh/plugins/` | `/home/kali/keeygcn/skills_dsh_redteam/plugins` | 17 research host-plane plugins: stage gates, route boost, trace vault, campaign memory, hunter, subagent providers, MCP studio, etc. |
| `framework/dsh/runtime/keeygeen-native-runtime/` | `/home/kali/dsh/local-plugins/keeygeen-native-runtime` | DSH native multi-agent runtime: workforce task board, coordination loops, task contracts, executor contracts, recovery, verification, output guard |
| `framework/dsh/shared/` | `skills_dsh_redteam/shared` | Shared ecosystem cooperation, independent review, command doctrine and boundary policy skills |
| `framework/dsh/lib/`, `src/`, `scripts/`, `tests/` | `skills_dsh_redteam/*` | Mode manager, deployment sources, verification tests |
| `framework/mcp/keeygeen-pentest-mcp/` | `dsh/local-plugins/keeygeen-pentest-mcp` | Unified MCP bridging the three local pentest backends (KeeYGeeN / PentestGPT / PentestAgent) |
| `framework/mcp/keeygeen-agent-control/` | `dsh/local-plugins/local-agent-control/keeygeen-agent-control` | Local agent control bridge |
| `framework/mcp/kg-dsh-compat-mcp.reference.mjs` | host service `kg-dsh-compat-mcp.mjs` | DSH-compatible MCP adapter for Claude Code: subagent spawn/send/wait, workflow, ralph, goal/schedule tools and ported plugin tools |
| `framework/mcp/mcp_*.py` | `/home/kali/keeygcn/mcp_*.py` | Original CTF/task/skill/vision MCP servers |
| `framework/ctf-runtime/` | `/home/kali/keeygcn/ctfagent`, top-level entry scripts and docs | Complete KeeYGeeN CTF agent Python runtime with orchestrator, solvers, attacks, tools, memory, RAG hooks, platform adapters and LLM clients (large model weights excluded) |
| `framework/skills/` | `.dsh/redteam/skills`, `skills_pentest`, `skills_ctf_full`, `shared/skills` | Additional extracted methodology library (150 unique red-team skills, 31 pentest skills, 37 CTF skills, 4 shared skills) |

## 2. What was deliberately excluded

- `.env`, API keys, auth tokens, MCP tokens, session databases and logs;
- user sessions, conversation history, challenge data and uploaded samples;
- local model weight `Qwen3-0.6B-Q8_0.gguf` (610 MB);
- `node_modules`, virtualenvs, caches, backups and binary dependencies.

`framework/mcp/kg-dsh-compat-mcp.reference.mjs` keeps the original path names as a reference implementation. The portable rewrite lives in `orchestration/` and does not require `/home/kali` or the original container.

## 3. Extracted orchestration relationship

The two DSH presets rely on the following task lifecycle:

1. **Coordinator** selects a preset and receives the user objective.
2. **Dispatch** creates bounded task rows with `key`, `prompt`, `acceptance[]`, `dependsOn[]`, `executor`, `context` (`fresh` or `fork`).
3. **Worker** claims the task; DSH native workers are `subagent` / `subagent_fork`; product workers are `claude-code` / `codex` CLI providers; native backends are KeeYGeeN, PentestGPT and PentestAgent.
4. **Result return** writes a bounded report; terminal state emits a deduplicated result event to the owner's inbox. The parent does not need to block waiting for all workers.
5. **Review** accepts only when evidence exists; otherwise it requests rework. `verified_success` is separate from plain `accepted`.
6. **Finalize** is gated on all tasks reaching a settled state.

The portable implementation in `orchestration/` maps these semantics onto a single JSON task board shared by CLI and MCP, so the same pattern works in DSH, OpenCode, Codex, Claude Code, Hermes and other MCP hosts.

### v2.1 executable adapter mapping

The v2.0 extraction of `framework/dsh/presets/keeygeen-pentest/agent.cordis.yml` omitted the `mcp-keeygeen-pentest` MCP client row that exists in the reference host patch at `cordis.patch.yml` line ~248. v2.1 restores that row in the portable preset as a templated plugin pointing at `framework/mcp/keeygeen-pentest-mcp/mcp-server.js --url <bridge> --token-file $DSH_HOME/keeygeen-mcp-token`, so the pentest preset actually mounts the three native backends (KeeYGeeN, PentestGPT, PentestAgent) instead of only naming them in persona text.

The same native invocation contracts are reproduced outside DSH:

- `orchestration/executors.mjs` builds the Claude Code (`claude -p --output-format stream-json --verbose`) and Codex (`codex exec --json --skip-git-repo-check --sandbox ... -C cwd -o file`) commands learned from `framework/dsh/plugins/dsh-product-subagents/lib/index.js`, plus OpenCode, Hermes and the three DSH backend commands.
- `orchestration/workers.mjs` claims a board task, invokes an executor, records the child `sessionId` and settles the task with the result envelope.
- `orchestration/adapters.mjs` installs host-native child definitions for Claude Code (`~/.claude/agents/*.md`), OpenCode (`~/.config/opencode/agent/*.md`, singular directory verified against CLI 1.19.6), a Hermes `mcp_servers` config entry, and the rendered DSH presets.

## 4. Attribution

The extracted DSH redteam plugin collection is based on `dsh-redteam-model` by SeaOf0 and contributors under the MIT License; its license is retained at `framework/dsh/LICENSE`. Original authors and repository references remain in the copied source headers and README files. The CTF agent runtime and custom plugins are included as research source with their original notices.
