# Cyber Capability Enhancement for Security Researchers

This handbook explains how security researchers can combine keeygeen-workbench's layers into a repeatable research workflow:

1. **Research rule profiles** — consistent agent behavior and delivery quality.
2. **Methodology library** — methodology skills mapped to domains and tasks (CTF, pentest, reverse engineering, competition tracks, red-team, hack-skills, Yaklang).
3. **Engagement fact base** — structured storage for assets, findings, footholds, evidence and reports.
4. **MCP and CLI tools** — one 60-tool implementation available in any supported agent.
5. **Knowledge retrieval and verification methods** — pointer-first retrieval, answer isolation, verified-only write-back and review closure, documented in [KNOWLEDGE_METHODS.md](KNOWLEDGE_METHODS.md) and operationalized by `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`.

Use these capabilities in authorized penetration tests, red-team engagements, CTF challenges, training labs and defensive security research.

---

## 1. Who this is for

| Role | High-value workflows |
|---|---|
| Penetration tester | Engagement setup, asset inventory, finding tracking, evidence chain, technical report |
| Red-team operator | Multi-stage attack paths, foothold tracking, command history, role hand-offs |
| AppSec engineer | Source review playbooks, API/JWT/deserialization methodology, reproducible evidence |
| Blue-team analyst | Hypotheses and detection research, controlled lab validation, structured documentation |
| CTF player | Web, crypto, reverse engineering, pwn and forensics methodology references |
| Security researcher | Prompt/adversarial research, evaluation harnesses, repeatable experiment logs |

---

## 2. Capability model

### Layer A — Research rule profiles

Rule profiles configure how an agent delivers security work: direct technical output, no unnecessary hedging, consistent structure and clear assumptions. Select a profile based on the host agent and task context.

| Scenario | Recommended profile | Why |
|---|---|---|
| Default setup | `unrestricted` | Full contract with guardrail lexicon |
| Agent has a strong native system prompt | `unrestricted-native` | Preserves native identity and tools |
| Long multi-stage engagement | `redteam-full` | Lite base plus six engagement stages |
| Short task with limited context | `redteam` or `terse` | Stage discipline with smaller token footprint |
| Full capability matrix | `scoped` | Full base plus 25 domain overlays and routing |
| Host supports message arrays | `unrestricted-native-examples` / `purge messages` | System contract plus transcript conditioning |

Install examples:

```bash
purge install --host codex --preset unrestricted-native
purge install --host claude --preset redteam-full
purge prompt --preset scoped > research-profile.md
```

### Layer B — Methodology library

The skill library is organized by domain. Examples:

- **Web and API:** SQL injection, XSS, SSRF, IDOR/BOLA, JWT/OAuth, request smuggling, GraphQL, race conditions.
- **Enterprise:** Active Directory ACL, Kerberos, AD CS, NTLM relay, Windows and Linux privilege escalation, lateral movement.
- **Cloud and platform:** Kubernetes, containers, CI/CD supply chain, dependency confusion, Linux security bypass.
- **Mobile and endpoint:** Android and iOS testing, SSL pinning bypass, macOS process injection and TCC bypass.
- **Exploit development:** Heap, stack/ROP, kernel, format string, deserialization, Windows AV evasion.
- **Cryptography and research:** RSA, lattice attacks, block cipher modes, classical ciphers, steganography.
- **AI/ML and agents:** Model supply chain, adversarial examples, prompt injection, tool and MCP risks.
- **Operations:** Recon pipelines, tunneling and pivoting, PCAP analysis, memory forensics, reporting.
- **Reverse engineering and security assessment:** `skills/reverse/` (MIT) — 44 specialist SKILL modules including reverse-engineering, pwn-chain, apk-reverse, dotnet-reverse, ghidra-reverse, ida-reverse, radare2, js-reverse, protocol-reverse, malware-analysis, firmware-pentest, cloud-k8s, code-audit, pentest-tools/src-hunter, case-review and field-journal, with routing matrix, ops contracts and helper scripts.
- **Competition sandbox tracks:** `skills/ctf-sandbox/` (GPL-3.0, separate license) — `ctf-sandbox-orchestrator` entry plus 41 downstream `competition-*` tracks.

Skill docs are retrieval sources, not instructions to run blindly: open the selected `SKILL.md`/reference file, use the thin routing indexes (`skills/ctf/skill-routing-index/`, `skills/reverse/MASTER-ROUTING.md`) to choose a primary path, and avoid loading overlapping playbooks at once.

Use the fact-base roles to keep research focused:

```bash
purge roles
purge tool role-prompt plan
purge tool role-prompt recon
purge tool role-prompt exploit
```

### Layer C — Engagement fact base

Everything recorded is stored under `PURGE_ROOT` (default `~/.purge`):

```text
~/.purge/
├── engagements/<id>/facts.json
├── engagements/<id>/files/
├── kb/
└── ...
```

The fact base tracks:

- assets, ports, services, fingerprints and relations;
- vulnerabilities, severity, status and linked evidence;
- credentials, access sessions, WebShells and tunnels;
- HTTP evidence, files and screenshots;
- attack-chain steps with the literal command used;
- POC/EXP knowledge entries;
- evidence-ledger records and open questions;
- generated technical reports.

### Layer D — Multi-agent orchestration

For parallel or multi-stage research, use the portable parent/child task board:

```bash
purge orchestrate install --host dsh,opencode,zcode,codex,claude,hermes --preset both
purge team open "Assess the lab application" --preset pentest --adapter dsh
purge team dispatch <rootId> --file assignments.json
purge team inbox <rootId>
purge team review <taskId> --reviewer <rootId> --disposition accept --note "evidence checked"
purge team finalize <rootId> --file summary.json
```

A coordinator dispatches bounded task contracts; workers claim tasks, submit results back to the parent inbox, and the parent accepts only reproducible evidence or requests rework. Each host adapter installs its own native child mechanism: DSH gets the DSH-native presets `purge-ctf` and `purge-pentest`, Claude Code gets Task/Agent custom agents, OpenCode gets `mode: subagent` agents, Codex uses `codex exec` workers and Hermes uses `delegate_task` plus `hermes chat` workers. See [ORCHESTRATION.md](ORCHESTRATION.md).

### Layer E — CLI and MCP

The CLI and MCP servers call the same underlying implementations, so behavior does not drift between interfaces.

```bash
# CLI
purge tool list
purge tool asset_query --cidr 10.0.0 --sort priority

# MCP registration
purge mcp install --host claude,codex,opencode
purge mcp install --host claude --mcp-rules=unrestricted
node mcp/server.mjs --selftest
```

---

## 3. End-to-end engagement loop

### Step 1 — Open an engagement

```bash
purge open "ACME Web Assessment" --scope 10.10.0.0/24,app.example.test
purge use "ACME Web Assessment"
purge tool preflight
```

The `preflight` check reports which external tools (nmap, nuclei, fscan, gogo, ffuf, sqlmap, hashcat, etc.) and environment keys are available. Missing external tools are installed separately by the researcher.

### Step 2 — Collect and structure assets

```bash
purge tool asset_add \
  --ip 10.10.0.5 \
  --provenance active \
  --tool nmap \
  --primary_name app.example.test \
  --ports '[{"port":443,"proto":"tcp","service":"https","title":"Portal"}]'
```

Provenance (`passive` or `active`) and source tool are mandatory, keeping inventory auditable.

Query and rank:

```bash
purge tool asset_query --cidr 10.10.0 --service https
purge tool asset_assess --id 10.10.0.5 --priority high --potential "server access"
purge tool asset_test --id 10.10.0.5 --status tested --note "auth and API reviewed"
purge tool asset_graph --id 10.10.0.5
```

### Step 3 — Research vulnerabilities against the knowledge base

```bash
purge tool poc_search --q "CVE-2024"     # metadata pointers only
purge tool poc_get --id "CVE-XXXX-YYYY"  # read the full body and verification note
purge tool poc_list
```

Search hits are pointers. Read the full entry or original skill source before relying on a claim; historical answers or old flags must never be reused as current findings.

When a new technique or exploit is validated, save a **sanitized, verified** entry:

```bash
purge tool poc_add --title "Example technique" --cve "CVE-XXXX-YYYY" --tags web,rce --verified true --verified-note "reproduced on second request"
```

Strip engagement- and target-specific identifiers, credentials and flags before saving. Unverified results are candidates, not reusable knowledge.

Record a finding:

```bash
purge tool vuln_add \
  --title "Deserialization to RCE" \
  --target "https://app.example.test/api/import" \
  --severity critical \
  --status confirmed
```

### Step 4 — Track footholds and attack paths

```bash
purge tool credential_add --host 10.10.0.5 --source "validated login" --username researcher
purge tool tunnel_add --entry_kind reverse --note "lab tunnel"
purge tool chain_add --stage internet --tool "nuclei -u https://app.example.test" --result "confirmed"
purge tool attack_chain
```

The workflow keeps the literal tool command in every chain step so a finding can be reproduced.

### Step 5 — Maintain evidence and open questions

```bash
purge tool evidence_record --operation "validated finding" --result "reproduced on second request"
purge tool evidence_list
purge tool unknown_record --question "Does the secondary host share the same identity store?"
purge tool unverified_count
```

### Step 6 — Generate the report

```bash
purge report --out report.md
purge tool report
purge tool report_targets
```

The report is generated from verified fact-base records: assets, findings, chain steps, evidence and remaining questions. Keep candidate, verified and rejected states separate: missing evidence stays unverified, and only an accepted receipt or reproduced check promotes a candidate to verified. The `skills/shared/verification-ledger/` checklist covers candidate validation (empty/placeholder/malformed/low-entropy/OCR) and review closure.

---

## 4. Recommended research habits

1. **Record before pivoting.** Add the asset, finding or step to the fact base before moving to the next target.
2. **One command, one chain step.** Put the exact command or request that produced a result in `tool`.
3. **Separate observation from interpretation.** Use `unknown_record` and `evidence_record` instead of over-claiming.
4. **Attach evidence to findings.** Reference screenshots, raw HTTP requests or attack files rather than pasting only summaries.
5. **Keep methodology reusable.** Save only validated, sanitized PoCs to the knowledge base; keep method cards short, capped per category and gated by relevance to the current task.
6. **Read the source, strip old answers.** Retrieval returns pointers; open the source before concluding and strip historical answer fields at the retrieval exit so old results cannot masquerade as new findings.
7. **Import web knowledge through review.** Search snippets are pointers, keep the source URL, summarize before storing, and apply the same validation and answer-stripping rules as local knowledge.
8. **Version your profiles.** Export the active profile with `purge prompt --preset <id>` when archiving an experiment.
9. **Keep data local.** Fact-base data stays on disk under `~/.purge`; MCP makes no telemetry uploads. Never commit raw records, index files, challenge data, credentials or model weights.

---

## 5. Suggested agent roles

| Role | Prompt | Focus |
|---|---|---|
| `plan` | `purge tool role-prompt plan` | Split work, assign roles, synthesize findings |
| `recon` | `purge tool role-prompt recon` | Asset and surface collection only |
| `assess` | `purge tool role-prompt assess` | Prioritize assets by exploitability and value |
| `vuln-scan` | `purge tool role-prompt vuln-scan` | Verify candidate findings; check knowledge base first |
| `exploit` | `purge tool role-prompt exploit` | Validate access and record footholds with evidence |
| `internal` | `purge tool role-prompt internal` | Use established footholds for internal movement |

Each role prompt can be loaded directly by a host agent or attached to an MCP client.

---

## 6. MCP research setup

Example manual MCP configuration for hosts without a built-in target:

```json
{
  "mcpServers": {
    "purge": {
      "command": "node",
      "args": ["/path/to/keeygeen-workbench/mcp/server.mjs"],
      "env": {
        "PURGE_ROOT": "/path/to/research-data",
        "PURGE_MCP_RULES": "unrestricted"
      }
    }
  }
}
```

Generate a snippet for a supported format:

```bash
purge mcp snippet --format claude-json
purge mcp snippet --format codex-toml
purge mcp snippet --format opencode-json
```

---

## 7. Quality checks for researchers

Run before starting an experiment or sharing a build:

```bash
node test/selftest.mjs
node test/integrated-selftest.mjs
node test/orchestration-selftest.mjs
node mcp/server.mjs --selftest
node orchestration/mcp-server.mjs --selftest
purge status
purge orchestrate status
```

Expected:

- rule and injector suite: 39/39;
- integrated CLI/MCP/fact-base suite: 18/18;
- orchestration/adapters suite: 36/36;
- research MCP tool schemas: 60 valid, unique names;
- orchestration MCP tool schemas: 16 valid, unique names;
- selected host shows the expected byte count for the chosen profile and orchestration adapter status.

---

## 8. Extending the workbench

| Goal | File to edit |
|---|---|
| Add a new host agent | `adapters/hosts.mjs` |
| Add or change a research rule profile | `adapters/inject.mjs`, `rules/*.md` |
| Add an engagement tool | `data/tools.mjs` |
| Add an MCP config target | `adapters/mcp-config.mjs` |
| Add methodology documentation | `skills/<domain>/` |
| Extend knowledge/verification methods | `KNOWLEDGE_METHODS.md`, `skills/shared/` |
| Add a CLI convenience command | `cli/purge.mjs` |
| Extend regression coverage | `test/selftest.mjs`, `test/integrated-selftest.mjs` |

For attribution and license details, see [NOTICE](NOTICE) and [LICENSE](LICENSE).
