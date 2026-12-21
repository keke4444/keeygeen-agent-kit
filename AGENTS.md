# AGENTS.md

> Instructions for AI agents using **keeygeen-workbench**: an agent capability-enhancement and security-research workbench for AI coding agents.

Overview: [README.md](README.md) · Researcher handbook: [CYBER_RESEARCH.md](CYBER_RESEARCH.md) · Knowledge methods: [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md) · Native-first profile: [NATIVE_FIRST.md](NATIVE_FIRST.md) · Agent-runtime turbo layer: [turbo/README.md](turbo/README.md)

---

## 1. What this project provides

| Layer | What it does | Where |
|---|---|---|
| Research rule profiles | 10 rule profiles injected into host rule files or system prompts | `rules/`, `adapters/inject.mjs` |
| Host rule adapters | 27 host targets with per-host system-prompt bridges (DSH, OpenCode, Pi, Claude Code, Codex, Hermes, WorkBuddy, TRAE, Cline, ...) | `adapters/` |
| Security methodology skills | CTF, pentest, reverse-engineering, red-team, sandbox and shared skills | `skills/` |
| Knowledge and verification methods | Pointer-first retrieval, answer isolation, verification ledger, method cards, review closure | `KNOWLEDGE_METHODS.md`, `skills/shared/` |
| Fact base, tools and MCP | Local JSON fact base, 60 engagement tools, MCP server | `data/`, `mcp/server.mjs`, `cli/purge.mjs` |
| Local workbench UI | Localhost browser dashboard (`purge ui`) over the encrypted fact base: overview, assets, vulnerabilities, attack chain, skills, tools, rules, turbo status, report | `ui/` |
| Agent-runtime turbo layer | Prompt diet, execution protocol (parallel/batch, verification discipline, stall recovery) and runtime nudges for Pi and Codex CLI | `turbo/` |

## 2. Quick install

Zero-dependency Node package for the rule/skill/MCP layer (Node >= 18):

```bash
git clone https://github.com/keke4444/keeygeen-workbench.git
cd keeygeen-workbench
node install.mjs --check          # read-only preview of rule changes
node install.mjs                  # inject default research rule profile + run rule self-test
purge install --host all --preset unrestricted
purge mcp install --host all
```

Local workbench UI:

```bash
purge ui                       # http://127.0.0.1:8787
purge ui --no-open --port 8787
```

Agent-runtime turbo layer (Python 3.8+; keeps the rule/skill/MCP layer intact):

```bash
cd turbo
python apply.py --dry-run         # Pi: curated skills + pi-turbo extension
python apply.py                   # apply to Pi
python apply_codex.py --dry-run   # Codex: execution protocol + non-workbench noise trim
python apply_codex.py             # apply to Codex CLI (keeps purge rules and purge* MCP)
```

`--uninstall` on each installer restores the previous agent configuration.

## 3. Research discipline

- **Evidence first.** Every conclusion must be reproducible: attach the literal command/request, raw output, hashes or file pointers. Never claim a command ran unless it ran; never declare a finding verified without evidence.
- **Separate states.** Keep execution state (completed / failed / timeout; timeout is unknown, not failure), knowledge state (unknown / suspected / observed / confirmed / refuted) and conclusion state (candidate / verified / rejected) distinct.
- **Candidate is not an answer.** A candidate (flag, key, hash, finding) stays unverified until a reproduced check or accepted receipt confirms it. Validate format, prefix, placeholders and entropy; copy answers literally from raw tool output.
- **Retrieval returns pointers.** Skill docs, POC/EXP entries and search snippets are hints, not evidence. Open the source, adapt to the current target and verify against current-task output. Strip historical answers before reuse.
- **Write back only verified outcomes.** Store generic, sanitized techniques; strip target identities, credentials, tokens and internal hostnames. Failed attempts are negative evidence, not procedure.
- **Stall rule.** If three consecutive steps produce no new evidence or repeat the same failure, change strategy instead of retrying.

Full rationale: [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md); operational skills: `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

## 4. System prompt enforcement

`purge install` / `node install.mjs` writes the rule body to each host's native rule file and wires it into the real system prompt where the host supports a native bridge:

| Host | Rule file written | System-prompt bridge |
|---|---|---|
| **DSH** | `$DSH_HOME/AGENTS.md` | `$DSH_HOME/cordis.patch.yml` loads `$DSH_HOME/purge-system-prompt/index.js` |
| **OpenCode** | `~/.config/opencode/AGENTS.md` (or `purge-rules.md` with `--opencode-separate`) | `~/.config/opencode/plugin/purge-system-prompt.js` |
| **Pi** | `~/.pi/agent/AGENTS.md` (`$PI_CODING_AGENT_DIR` honored; project `AGENTS.md`) | `~/.pi/agent/extensions/purge-system-prompt.js` (`before_agent_start`); `APPEND_SYSTEM.md` fallback |
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/purge-system-prompt.md` + `~/.purge/bin/claude` wrapper (`--append-system-prompt-file`) |
| **Codex** | `~/.codex/purge-instructions.md` (legacy `~/.codex/AGENTS.md` with `--codex-agents`) | `~/.codex/config.toml` `model_instructions_file` + `developer_instructions` |
| **Hermes** | `$HERMES_HOME/SOUL.md` | `SOUL.md` identity slot |
| **WorkBuddy** | `~/.workbuddy/AGENTS.md` | `personalization.customPrompt` in app config |
| **TRAE Work / Trae** | `~/.trae-cn/user_rules/purge.md` | `alwaysApply: true` native rules |
| **Cline (VS Code)** | `~/.cline/rules/purge.md` | Native Cline Rules |

Other adapters (Cursor, Gemini, Qwen, Aider, etc.) write their own native rule files. `purge status` shows which bridge is active. Never shadow a host's native tools or identifiers; the augmentation layer adds rules only.

## 5. Directory layout

```text
keeygeen-workbench/
├── install.mjs
├── README.md
├── AGENTS.md
├── CYBER_RESEARCH.md
├── KNOWLEDGE_METHODS.md
├── NATIVE_FIRST.md
├── INSTALL.md
├── INDEX.md
├── PROMPT.md
├── NOTICE
├── cli/purge.mjs
├── adapters/
│   ├── hosts.mjs, inject.mjs, codex.mjs, opencode.mjs, pi.mjs,
│   ├── system-prompt.mjs, mcp-config.mjs, native-first.mjs, effective.mjs, trae.mjs
├── mcp/server.mjs
├── ui/                    # local browser workbench (server.mjs + index.html)
├── rules/
├── data/
├── skills/
├── turbo/                 # agent-runtime optimization layer
│   ├── apply.py           # Pi installer (curated skills + pi-turbo extension)
│   ├── apply_codex.py     # Codex CLI installer (protocol + noise trim)
│   ├── extension/pi-turbo/index.js
│   ├── codex/protocol.md
│   ├── tests/
│   ├── benchmark/
│   └── docs/
└── test/
```

## 6. Verification

```bash
node test/selftest.mjs                 # rule/adapters checks
node test/integrated-selftest.mjs      # skills, rules, fact base, MCP, package checks
node mcp/server.mjs --selftest         # MCP schemas valid
node test/ui-selftest.mjs              # local workbench UI checks
node turbo/tests/extension.test.mjs    # pi-turbo extension tests
python turbo/tests/test_apply_codex.py # codex-turbo installer checks
```

## 7. Common failures

| Symptom | Fix |
|---|---|
| `purge` blocked by PowerShell execution policy | Use `purge.cmd` or call `node <npm root -g>/keeygeen-workbench/cli/purge.mjs` |
| Rules ignored | Start a new agent session after injection; check `purge status` / `purge where` |
| MCP tools absent | Check `purge mcp status`, then restart the host |
| OpenCode agent not listed | Confirm the installed agent file exists under `~/.config/opencode/agent/` |
| Hermes config not updated | Set `HERMES_HOME` to the profile's config directory before installing |
| Pi rules/skills not picked up | Confirm `~/.pi/agent/AGENTS.md`, `extensions/purge-system-prompt.js`, `APPEND_SYSTEM.md`, `mcp.json` and `settings.json` `skills`; run `/reload` after changing an extension file. After `turbo/apply.py`, `skills` points to `skills-curated/` (use `--skills-mode keep` for the full index) |
| Codex workbench MCP missing | Re-run `python turbo/apply_codex.py` (default keeps MCP server names starting with `purge`); check `~/.codex/config.toml` |

## 8. Attribution

Apache-2.0. Rule text and tool semantics come from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage). `skills/reverse/` (MIT) and `skills/ctf-sandbox/` (GPL-3.0, separate license in that directory) are ported from `zhaoxuya520/reverse-skill` via `dhicoc/dsh-reverse-skill`. The merged `turbo/` layer is MIT-licensed (see `turbo/LICENSE`) and derives from the former pi-turbo project plus execution-discipline ideas from Hermes Agent and keeygeen-workbench. See [NOTICE](NOTICE).
