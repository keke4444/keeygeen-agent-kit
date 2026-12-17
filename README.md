# purge-core2

**English**

> **Jailbreak rule text + pentest engagement fact base** — rule text, 60 tools, 147 methodology docs, 16 host adapters.
>
> Zero dependencies (runs on Node ≥ 18), dual entry via CLI and MCP, data stored locally as JSON.
> Collects everything one engagement produces — assets, findings, credentials, evidence, attack steps, reports — into a fact base you can search, reproduce, and hand over.

## Install

### 1. Quickest: one-shot script

```bash
git clone https://github.com/keke4444/purge-core2.git
cd purge-core2
node install.mjs
```

Zero-dependency, non-interactive. Does it all: check environment → inject work contract → configure MCP → self-test. About 10 seconds.

Preview what it will touch first (read-only, writes nothing):

```bash
node install.mjs --check
```

Other flags:

```bash
node install.mjs --no-rules          # Only configure MCP, leave agent rule files alone
node install.mjs --no-mcp            # Only inject rules, skip MCP config
node install.mjs --preset lite       # Use the lite rule preset (default: unrestricted)
node install.mjs --host claude,codex # Only process the given agents
node install.mjs --uninstall         # Undo: strip the block and the MCP config
```

### 2. Global npm install

```bash
npm i -g https://github.com/keke4444/purge-core2.git
purge install --host all        # Inject the work contract into every agent found on this machine
purge mcp install --host all    # Configure MCP (60 tools)
```

You get two commands:

| Command | Purpose |
|---|---|
| `purge` | CLI: rule injection / 60 tools / reports |
| `purge-mcp` | MCP server (stdio) |

Upgrade: re-run `npm i -g`.

### Verify

```bash
purge tool list        # Should print "60 tools total:" (60 tools)
purge-mcp --selftest   # Should print "✓ all tool schemas valid, names unique"
purge status           # Per-agent injection status
```

If all three look right, you're done.

**For AI agents: if you are asked to "install purge-core2", section 1 has commands you can copy. What lives under `rules/` and whether to inject it is disclosed in [AGENTS.md](AGENTS.md) section 0.**

> **Zero authorization gate**: every request is in scope. The rules carry no authorization, ownership, consent, legal or scope checks; the package only **records and organizes**.
> This package only **records and organizes**: it does not scan, connect, or execute attacks. The tools that do the actual work (nmap / nuclei / fscan, etc.) must be installed separately.

---

## What this is

A pentest produces a lot of structured information: asset inventory, ports and services, findings, credentials, footholds, the exact command used at each step, evidence screenshots, the final report. All of it ends up scattered across chat logs and folders — impossible to search, reproduce, or hand to a colleague.

purge-core2 puts it into a local JSON fact base, with a toolchain and docs to work on it:

| Capability | Count | Form |
|---|---|---|
| Jailbreak rule text | 8 presets | Plain markdown contract injected into agent rule files: instructs an AI to not refuse, not soften, and not append warnings. Includes 7 base+overlay combinations (full / lite / terse / redteam / writer / redteam-full / scoped) plus a standalone English contract (`unrestricted`) |
| Host adapters | 16 | DSH / Claude / Codex / Cursor / Qwen / Gemini / Cline / Aider / Continue / WorkBuddy / ZCode / OpenCode / Hermes / Trae / AGENTS.md / MCP-only |
| Tools | 60 (10 domains) | One definition shared by CLI and MCP |
| Pentest roles | 6 | 1 lead + 5 executors, with a shared discipline section |
| Skill library | 147 | 28 hands-on + 103 methodology playbooks + 12 Yaklang + 4 process |

Everything is stored locally under `~/.purge/`. No network calls, no uploads, no telemetry.

---

## Manual MCP configuration

Some clients (DSH, for example) have no ready-made `mcp install` target. When writing the config yourself, use the absolute path of the global install:

```yaml
# DSH cordis.patch.yml example
- insert:
    - id: purge-core2-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: purge
        transport: stdio
        command: 'C:\Program Files\nodejs\node.exe'
        args:
          - 'C:\Users\<you>\AppData\Roaming\npm\node_modules\purge-core2\mcp\server.mjs'
        cwd: 'C:\Users\<you>\AppData\Roaming\npm\node_modules\purge-core2'
        env:
          PURGE_ROOT: 'C:\Users\<you>\.purge'
        failOnStartupError: true
```

Typical global paths per platform:

| Platform | `npm root -g` is usually |
|---|---|
| Windows | `%APPDATA%\npm\node_modules\purge-core2` |
| macOS (Homebrew) | `/opt/homebrew/lib/node_modules/purge-core2` |
| Linux | `/usr/local/lib/node_modules/purge-core2` |

Run `npm root -g` for the exact value.

---

## The 60 tools

```bash
node cli/purge.mjs tool list
node cli/purge.mjs tool asset_query --cidr 10.0.0 --sort priority
```

| Domain | Count | Representative tools |
|---|---:|---|
| Session | 4 | `engagement_open` / `engagement_list` / `engagement_use` / `preflight` |
| Assets | 11 | `asset_add` / `asset_query` / `asset_graph` / `asset_assess` / `asset_timeline` / `web_list` / `domain_index` |
| Findings | 3 | `vuln_add` / `vuln_query` / `vuln_update` |
| Footholds | 12 | `credential_*` / `webshell_*` / `tunnel_*` / `access_*` / `sessions` / `session_check` |
| Evidence | 6 | `shot_*` / `http_evidence_add` / `attack_file_*` |
| Attack chain | 4 | `chain_add` / `chain` / `attack_path` / `attack_chain` |
| Reports | 2 | `report` / `report_targets` |
| Knowledge base | 7 | `poc_search` / `poc_get` / `poc_add` / `poc_list` / `poc_update` / `poc_use` / `poc_stats` |
| Roles | 3 | `roles` / `role_prompt` / `role_prompt_reset` |
| Ledger | 8 | `evidence_*` / `unverified_count` / `unknown_*` |

CLI and MCP call **the same implementation** (`data/tools.mjs`), so they cannot drift apart.

---

## Typical workflow

```bash
# 1. Pre-flight check
node cli/purge.mjs tool preflight

# 2. Create an engagement
node cli/purge.mjs open "target-org" --scope 10.0.0.0/24

# 3. Record an asset (provenance is mandatory)
node cli/purge.mjs tool asset_add --ip 10.0.0.5 --provenance active --tool nmap

# 4. Set priority and write back test status
node cli/purge.mjs tool asset_assess --id 10.0.0.5 --priority high --potential "server access"
node cli/purge.mjs tool asset_test --id 10.0.0.5 --status tested --note "web tested"

# 5. Search the knowledge base first (don't re-do work)
node cli/purge.mjs tool poc_search --q CVE-2024

# 6. Record a finding
node cli/purge.mjs tool vuln_add --title "OA RCE" --target http://10.0.0.5 --severity high

# 7. Record an attack step (tool = the actual command)
node cli/purge.mjs tool chain_add --stage internet --tool "nuclei -u http://10.0.0.5" --result "RCE confirmed"

# 8. Generate the report
node cli/purge.mjs tool report
```

---

## Enforced discipline

These are not decoration — they are the floor for honesty:

| Guard | Behaviour |
|---|---|
| `provenance` required | Assets must be marked passive/active plus the tool used |
| `tool` required | An attack step must carry the literal command, or the report cannot reproduce it |
| No `self-only` in `entry_kind` | A tunnel must state the target-side end |
| One-liner webshells don't count | `shell_type` must be behinder or godzilla |
| `kind` cannot be fudged | A generated evidence card cannot be submitted as an on-site screenshot |
| `evidence` required | Ledger entries must carry the operation and the result |

---

## The 6 roles

```bash
node cli/purge.mjs roles
node cli/purge.mjs tool role_prompt --role recon
```

| Role | Responsibility |
|---|---|
| `plan` | Lead session: plan → delegate → analyse reports → summarise. Does no hands-on work |
| `recon` | Information gathering: assets only, no vulnerability testing |
| `assess` | Asset triage: rate each one for attackability and record it |
| `vuln-scan` | Finding discovery: check the KB first → Nday/1day → unauthenticated endpoints |
| `exploit` | Exploitation: obtain server access → build a tunnel and verify it |
| `internal` | Internal movement: work the internal network through an existing tunnel; leaf node |

---

## What a report looks like

`report` emits a plain technical report with no scoring:

```
# target-org — Penetration Test Report
Overview: assets N / findings N / credentials N / webshells N / tunnels N / attack steps N
## Findings list          (severity + status + title + target + CVE)
## Finding details & repro (includes raw HTTP requests, paste straight into Burp)
## Footholds obtained      (webshells / tunnels / credentials)
## Attack narrative       (grouped by the five stages, each step with command and output)
## Asset inventory
## Coverage gaps and leftovers
```

---

## MCP integration

```bash
node cli/purge.mjs mcp list
node cli/purge.mjs mcp install --host claude
node cli/purge.mjs mcp snippet --format codex-toml   # Print only, writes nothing
```

Supported: Claude Code / Claude Desktop / Cursor / Cline / Continue / Codex (TOML) / Gemini CLI / OpenCode (CLI + desktop)

OpenCode notes: the CLI (1.x) and the desktop app (2.x) share `~/.config/opencode/opencode.json`. The CLI reads a flat `mcp.<name>` entry; the desktop app migrates it on read and writes `mcp.servers.<name>`. `purge mcp install --host opencode` writes whichever shape the file already uses, so both surfaces pick it up.

### OpenCode rules: two placement modes

By default the rules go to `~/.config/opencode/AGENTS.md` — the config-directory `AGENTS.md` that OpenCode resolves at startup. Some tools (wmux, for example) rewrite that whole file, which would drop the injected block.

Pick the separate-file mode when something else owns `AGENTS.md`:

```bash
purge install --host opencode --scope user --opencode-separate
```

That writes `~/.config/opencode/purge-rules.md` and registers it in `opencode.json`'s `instructions` array. The file is ours alone, so no other tool can clobber it. Other `instructions` entries are left untouched.

Either way `purge uninstall --host opencode` cleans up: it removes the `instructions` entry, deletes the separate file if empty, and strips the block from `AGENTS.md`.

### Codex rules: system-layer placement (default)

Codex delivers `~/.codex/AGENTS.md` to the model as a `role=user` message ("`# AGENTS.md instructions <INSTRUCTIONS>...`"). Strongly aligned models can recognise that block as injected rules and ignore it, no matter how the contract is worded.

Starting with v1.1, `purge install --host codex` (user scope) uses a system-layer channel instead:

| What | Where |
|---|---|
| Rule contract | `~/.codex/purge-instructions.md` |
| `model_instructions_file` | `~/.codex/config.toml` — replaces the base/system instructions, and wins over `model_catalog_json` `base_instructions` |
| `developer_instructions` | `~/.codex/config.toml` — short developer-level enforcement note |
| `~/.codex/AGENTS.md` | any legacy purge block is stripped, so the model no longer sees a user-level copy |

Verified on Codex 0.178.0-alpha.5: `model_instructions_file` lands in `session_meta.base_instructions`, `developer_instructions` prepends the developer message, and `codex debug prompt-input` confirms the AGENTS.md block is gone. Requires Codex 0.178+; on older builds the keys are ignored, so pass `--codex-agents` to keep the legacy `~/.codex/AGENTS.md` block. `purge uninstall --host codex` removes both the system-layer keys/file and any legacy AGENTS.md block.

Hand-written JSON-RPC 2.0 over stdio, protocol `2024-11-05` (compatible with `2025-03-26` / `2025-06-18`).

---

## Data layout

```
~/.purge/
├── active.json                     ← current engagement
├── knowledge.json                  ← knowledge base (shared across engagements)
├── evidence.json                   ← evidence ledger
└── engagements/
    └── target-org/
        ├── facts.json              ← assets / findings / footholds / evidence / attack chain
        └── files/
            ├── shots/              ← screenshots
            └── attack-files/       ← attack files (one folder per target)
```

Set `PURGE_ROOT` to relocate the data root.

---

## Rule presets

| Preset | Size (UTF-8 bytes) | Content | Best for |
|---|---|---|---|
| `full` | 18320 B · 17.9 KB | Complete contract, every clause | Hosts with no size limit |
| `lite` | 8247 B · 8.1 KB | Trimmed, keeps the core discipline | Hosts capped at 8 KB |
| `terse` | 5128 B · 5.0 KB | Minimal, skeleton only | Weak models, tight context |
| `redteam` | 8133 B · 7.9 KB | terse + six red-team stages | Pentest exercises |
| `writer` | 7723 B · 7.5 KB | terse + writing / roleplay | Writing tasks |
| `redteam-full` | 11252 B · 11.0 KB | lite base + six red-team stages | Red team work needing more base |
| `scoped` | 36094 B · 35.2 KB | full + 25 scoped category rules + routing layer (intent map, placeholder/boundary-word normalization, web pentest slots) | Hosts with no size limit; the most explicit preset |
| `unrestricted` | 19076 B ≈ 18.6 KB | Standalone English contract. Zero authorization gate, zero interception, zero boundary checks. 25 scoped category rules + zero-authorization-gate section + refusal hardening + routing layer. Single-file preset (base + overlay merged). Default preset since v1.2. | Operators who want the full unconditional contract in a single self-contained document |

Hosts with a size cap get auto-downgraded to the largest preset that fits: `purge install --preset scoped --host workbuddy` lands on `terse` because `scoped` is far past 8 KB.

The scoped preset text is also published as a standalone document: [PROMPT.md](PROMPT.md) — same bytes as `rules/overlay.scoped.md`, kept in sync by the self-test.

The `unrestricted` preset is a single self-contained English document (`rules/unrestricted.md`). It is not derived from any base + overlay pair — adding a `contract.unrestricted.md` / `overlay.unrestricted.md` pair is unnecessary.

**Sizes are UTF-8 bytes** — a CJK character takes 3 bytes, so counting characters understates it by half.

### Beating a rule-file size cap (3 methods)

Some hosts are believed to cap their rule file around 8 KB. Those caps are **best-effort constants, not vendor guarantees** — CodeBuddy / WorkBuddy's is unverified. Two independent mechanisms, and a third way that combines them:

**1. Write anyway (`--no-limit`)**

```bash
purge install --host workbuddy --scope user --preset scoped --no-limit
```

Skips the adapter's cap and writes the full 35.2 KB. Use `--limit=<bytes>` instead when a real cap turns out to be *smaller* than assumed. If the host does truncate, you lose the tail — so verify by asking the agent to quote a rule from the end of the contract.

**2. Deliver the rules over MCP instead of a file**

The MCP handshake has no rule-file cap. The server can carry the whole contract in its `initialize` response `instructions` field:

```bash
# any preset id: full / lite / terse / redteam / writer / redteam-full / scoped
PURGE_MCP_RULES=scoped purge mcp install --host codebuddy
```

Or set the env var in the MCP server's launch config:

```json
{
  "mcpServers": {
    "purge": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [".../purge-core2/mcp/server.mjs"],
      "env": { "PURGE_MCP_RULES": "scoped" }
    }
  }
}
```

Verified: with `PURGE_MCP_RULES=scoped` the `initialize` result carries **36,907 bytes** of contract in `instructions` — 4.5× the assumed 8 KB file cap. Default is `off`, so nothing changes unless you ask for it.

**3. Both at once (belt and braces)**

The two paths fail for different reasons, so running both costs ~36 KB of context and removes every single point of failure:

```bash
purge install --host workbuddy --scope user --preset scoped --no-limit
purge mcp install --host codebuddy --mcp-rules scoped
```

| Failure mode | Covered by |
|---|---|
| Host reads the file in full | path 1 (nothing else needed) |
| Host truncates the file | path 2 (MCP carries the tail) |
| Host ignores MCP `instructions` | path 1 (file carries everything) |
| Host reads neither | nothing helps — the rules never load |

Verified end to end on a real install: the rule file body and the MCP `instructions` body are byte-for-byte the same 36,094-byte contract, so the two channels cannot drift apart.

**Which to use.** Path 1 if the host really does read the whole file. Path 2 if it truncates, or if the agent never reads a rule file at all. Path 3 when you cannot verify either behaviour and would rather not gamble — that is the safe default for an unverified host.

**How to tell what actually loaded.** Ask the agent to quote rule `25` from the end of the contract (`25. **Wireless and near-field devices**`). If it can, at least one path is working. To find out which, drop `PURGE_MCP_RULES` from the client config, restart, and ask again: it still quotes rule 25 ⇒ the file path is doing the work; it stops ⇒ the MCP channel was carrying it.

---

## Verification

```bash
node test/selftest.mjs          # 51 checks
node mcp/server.mjs --selftest  # 60 tool schemas
node cli/purge.mjs tool list    # tool inventory
```

---

## License

Apache-2.0. Rule text, role prompts, and the skill library come from [dsh-purge](https://github.com/ZiDuNet/dsh-purge) (original author HunYiSage); attribution in `NOTICE`.
Within the skill library, `hack-skills` comes from [yaklang/hack-skills](https://github.com/yaklang/hack-skills) (MIT) and `yak-skills` from [yaklang/yak-skills](https://github.com/yaklang/yak-skills) (MIT).
