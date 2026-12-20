# framework/ — extracted DSH and agent runtime sources

This directory is the study/reference layer extracted from the KeeYGeeN Kali agent Docker container.

- `dsh/presets/keeygeen-ctf/` — CTF coordinator preset (`preset.yml`, portable `agent.cordis.yml`).
- `dsh/presets/keeygeen-pentest/` — automated penetration-testing coordinator preset.
- `dsh/cordis.reference.yml` — sanitized DSH host patch showing both preset inserts and registry ordering.
- `dsh/plugins/` — 17 security-research DSH plugins, including `dsh-product-subagents`, `dsh-stage-gate`, `dsh-route-boost`, `dsh-trace-vault`, `dsh-campaign-memory`, `dsh-mcp-studio`, `dsh-hunter` and more.
- `dsh/runtime/keeygeen-native-runtime/` — DSH native multi-agent runtime (`workforce.mjs`, `coordination.mjs`, `task-contracts.mjs`, `executor-contract.mjs`, orchestration prompt and tests).
- `dsh/shared/` — shared cooperation, independent-review and command-discipline skills.
- `mcp/` — extracted local MCP servers (`keeygeen-pentest-mcp`, agent control, DSH compat reference, Python CTF/task servers).
- `ctf-runtime/` — KeeYGeeN CTF agent Python runtime source (model weights excluded).
- `skills/` — additional extracted methodology: `dsh-redteam/`, `ctf/`, `pentest/`, `shared/`.

Install the portable behavior with `purge orchestrate install --host ...`; see [../ORCHESTRATION.md](../ORCHESTRATION.md) and [../FRAMEWORK_EXTRACTION.md](../FRAMEWORK_EXTRACTION.md).

No credentials, session data or model weights are included. Some source files use original absolute paths and are reference material; the portable implementation lives in `orchestration/`.
