# DSH adapter

This directory is the **DSH-specific adapter layer** of keeygeen-workbench. Everything that only makes sense on DSH (DeepSeek Harness) lives here; other hosts have their own mechanisms and are handled by their own adapters.

DSH is not treated as a generic CLI agent. Its native child-agent mechanism is the pair `subagent` (fresh, continuable) and `subagent_fork` (inherited context), plus `workflow` and `ralph` for structured fan-out and iterative verification. The portable `team_*` board is mounted next to those tools as the cross-host coordination layer.

## What `purge orchestrate install --host dsh` installs

Presets are rendered from `presets/` and written to `$DSH_HOME/.agent-presets/`:

| Preset | Source | Purpose |
|---|---|---|
| `purge-ctf` | `presets/purge-ctf/` | CTF-solving coordinator: challenge identification, falsifiable hypotheses, evidence preservation, independent flag verification, write-up |
| `purge-pentest` | `presets/purge-pentest/` | Full-chain assessment coordinator: decision-tree reasoning, evidence grading, DSH-native delegation, purge fact base |

The installer replaces these placeholders with absolute local paths:

- `__NODE_BIN__` - current Node executable;
- `__PURGE_ROOT__` - repository root;
- `__PURGE_DATA__` - purge data root;
- `__DSH_HOME__` - DSH home.

Each rendered preset mounts:

- `purge` MCP (`mcp/server.mjs`) - local engagement fact base;
- `orchestration` MCP (`orchestration/mcp-server.mjs`) - shared parent/child task board, 16 `team_*` tools;
- `subagent` (spawn) and `subagent_fork` (fork) with `backgroundMode: continuable`;
- `workflow-ptc`, `workflow`, `ralph` for fan-out and iterative verification.

The pentest preset also keeps disabled `subagent_codex` / `subagent_claude_code` product-provider rows. Enable them only when the local DSH installation provides the matching provider plugin; they are a DSH-native mechanism, not a portable dependency.

Skill directories point into this repository's `skills/` tree (`skills/ctf`, `skills/pentest`, `skills/reverse`, `skills/ctf-sandbox`, `skills/shared`, `skills/dsh-redteam`, `skills/hack-skills`, `skills/redteam`, `skills/yak-skills`).

## System prompt rule injection

`purge install --host dsh` writes the research rule profile to `$DSH_HOME/AGENTS.md` and installs `$DSH_HOME/purge-system-prompt/index.js` as a DSH plugin. The plugin is registered through `$DSH_HOME/cordis.patch.yml` (the home-level patch applied over every DSH profile) and calls `ctx.systemPrompt.section({ name: 'purge:system', order: 950, text: () => readFileSync(AGENTS.md) })`. This is separate from DSH's own `dsh-agent-instructions` loader, which treats `AGENTS.md` as a lower-priority system-reminder message; the plugin puts the rules into the actual system prompt. Uninstall removes the patch block and plugin directory while preserving other home-patch entries.

## External agents from DSH

DSH uses its own native subagents for in-host work. When a task benefits from a different agent runtime, use the portable orchestration board (`team_dispatch` + `team_run` / `purge team run`) with executor `claude`, `codex`, `opencode` or `hermes`. Those launchers are host-neutral and live in `orchestration/executors.mjs`.

No Kali-specific external agents, host bridges or CTF runtime are required or bundled. A DSH environment that has extra backends can still connect them through its own MCP configuration.

## Reference sources

The remaining files are DSH-specific reference material kept inside the adapter, not a top-level framework:

| Path | Content |
|---|---|
| `presets/` | Portable presets installed by keeygeen-workbench |
| `plugins/` | 17 DSH security-research plugins, including `dsh-product-subagents`, stages, trace vault, campaign memory, MCP studio and hunter |
| `runtime/native-orchestration-runtime/` | DSH native multi-agent runtime reference (workforce, coordination, contracts, recovery, output guard) |
| `shared/` | DSH shared cooperation, independent-review and command-discipline skills, plus reference notes/scripts |
| `reference/cordis.reference.yml` | Sanitized host-patch reference showing preset inserts and registry ordering |
| `lib/`, `src/`, `scripts/`, `tests/` | Upstream plugin bundle support code and tests |
| `UPSTREAM_README.md`, `LICENSE` | Upstream `dsh-redteam-model` notice and MIT license |

Original absolute paths in reference files are kept as study material; the portable runtime never depends on them. Credentials, user sessions, challenge data, model weights and caches are excluded.

## Provenance

DSH plugin/runtime reference material is adapted from `dsh-redteam-model` by SeaOf0 and contributors (MIT; see `LICENSE` and top-level `NOTICE`). Presets and the `team_*` orchestration protocol are keeygeen-workbench's portable adapter layer.
