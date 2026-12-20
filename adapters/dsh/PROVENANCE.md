# DSH adapter provenance

The DSH-specific reference material under `adapters/dsh/` was extracted from the author's Kali agent container and sanitized for study inside the DSH adapter. It is no longer a top-level `framework/` layer.

| Path | Original source | Content |
|---|---|---|
| `presets/purge-ctf/`, `presets/purge-pentest/` | portable rewrite of the DSH preset structure | CTF and pentest coordinator presets installed by `purge orchestrate install --host dsh` |
| `plugins/` | `skills_dsh_redteam/plugins` | 17 DSH research plugins: stage gates, route boost, trace vault, campaign memory, hunter, product subagents, MCP studio and others |
| `runtime/native-orchestration-runtime/` | DSH local plugin `keeygeen-native-runtime` | DSH native multi-agent runtime reference: workforce, coordination, contracts, recovery, output guard |
| `shared/` | DSH shared reference assets | Cooperation, independent-review and command-discipline material |
| `reference/cordis.reference.yml` | sanitized DSH host patch | Host patch reference showing preset inserts and registry ordering |
| `lib/`, `src/`, `scripts/`, `tests/` | upstream `dsh-redteam-model` bundle support | Plugin support code and tests |
| `UPSTREAM_README.md`, `LICENSE` | upstream `dsh-redteam-model` | Upstream notice and MIT license |

Excluded: credentials, user sessions, challenge data, model weights, caches, backups, virtualenvs and node_modules. Kali-specific external agents (KeeYGeeN/PentestGPT/PentestAgent), their host bridges, MCP servers and CTF runtime are not part of the repository. A DSH environment that has extra backends can wire them through its own local MCP configuration.

Original absolute paths inside reference files are not used by the portable runtime. The portable presets are rendered from `presets/` with local paths and mount only `mcp/server.mjs` and `orchestration/mcp-server.mjs`.
