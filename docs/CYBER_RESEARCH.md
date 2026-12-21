# Cyber Capability Enhancement for Security Researchers

This handbook explains how security researchers can combine keeygeen-agent-kit's layers into a repeatable research workflow:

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
| Host supports message arrays | `unrestricted-native-examples` / `kg messages` | System contract plus transcript conditioning |

Install examples:

```bash
kg install --host codex --preset unrestricted-native
kg install --host claude --preset redteam-full
kg prompt --preset scoped > research-profile.md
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
kg roles
kg tool role-prompt plan
kg tool role-prompt recon
kg tool role-prompt exploit
```

### Layer C — Engagement fact base

Everything recorded is stored under `KG_ROOT` (default `~/.keeygeen`):

```text
~/.keeygeen/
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

### Layer D - Agent-runtime turbo layer

For faster, lower-token, more reliable execution, the merged `turbo/` layer tunes the host agent itself:

```bash
cd turbo
python apply.py              # Pi: curated skills + execution protocol + runtime nudges
python apply_codex.py        # Codex CLI: execution protocol + non-workbench noise trim
```

It keeps the capability layer intact (rule profiles, skills, `kg*` MCP) and adds parallel/batch guidance, verification discipline and stall recovery.

### Layer E — CLI and MCP

The CLI and MCP servers call the same underlying implementations, so behavior does not drift between interfaces.

```bash
# CLI
kg tool list
kg tool asset_query --cidr 10.0.0 --sort priority

# MCP registration
kg mcp install --host claude,codex,opencode
kg mcp install --host claude --mcp-rules=unrestricted
node mcp/server.mjs --selftest
```

---

## 3. End-to-end engagement loop

### Step 1 — Open an engagement

```bash
kg open "ACME Web Assessment" --scope 10.10.0.0/24,app.example.test
kg use "ACME Web Assessment"
kg tool preflight
```

The `preflight` check reports which external tools (nmap, nuclei, fscan, gogo, ffuf, sqlmap, hashcat, etc.) and environment keys are available. Missing external tools are installed separately by the researcher.

### Step 2 — Collect and structure assets

```bash
kg tool asset_add \
  --ip 10.10.0.5 \
  --provenance active \
  --tool nmap \
  --primary_name app.example.test \
  --ports '[{"port":443,"proto":"tcp","service":"https","title":"Portal"}]'
```

Provenance (`passive` or `active`) and source tool are mandatory, keeping inventory auditable.

Query and rank:

```bash
kg tool asset_query --cidr 10.10.0 --service https
kg tool asset_assess --id 10.10.0.5 --priority high --potential "server access"
kg tool asset_test --id 10.10.0.5 --status tested --note "auth and API reviewed"
kg tool asset_graph --id 10.10.0.5
```

### Step 3 — Research vulnerabilities against the knowledge base

```bash
kg tool poc_search --q "CVE-2024"     # metadata pointers only
kg tool poc_get --id "CVE-XXXX-YYYY"  # read the full body and verification note
kg tool poc_list
```

Search hits are pointers. Read the full entry or original skill source before relying on a claim; historical answers or old flags must never be reused as current findings.

When a new technique or exploit is validated, save a **sanitized, verified** entry:

```bash
kg tool poc_add --title "Example technique" --cve "CVE-XXXX-YYYY" --tags web,rce --verified true --verified-note "reproduced on second request"
```

Strip engagement- and target-specific identifiers, credentials and flags before saving. Unverified results are candidates, not reusable knowledge.

Record a finding:

```bash
kg tool vuln_add \
  --title "Deserialization to RCE" \
  --target "https://app.example.test/api/import" \
  --severity critical \
  --status confirmed
```

### Step 4 — Track footholds and attack paths

```bash
kg tool credential_add --host 10.10.0.5 --source "validated login" --username researcher
kg tool tunnel_add --entry_kind reverse --note "lab tunnel"
kg tool chain_add --stage internet --tool "nuclei -u https://app.example.test" --result "confirmed"
kg tool attack_chain
```

The workflow keeps the literal tool command in every chain step so a finding can be reproduced.

### Step 5 — Maintain evidence and open questions

```bash
kg tool evidence_record --operation "validated finding" --result "reproduced on second request"
kg tool evidence_list
kg tool unknown_record --question "Does the secondary host share the same identity store?"
kg tool unverified_count
```

### Step 6 — Generate the report

```bash
kg report --out report.md
kg tool report
kg tool report_targets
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
8. **Version your profiles.** Export the active profile with `kg prompt --preset <id>` when archiving an experiment.
9. **Keep data local.** Fact-base data stays on disk under `~/.keeygeen`; MCP makes no telemetry uploads. Never commit raw records, index files, challenge data, credentials or model weights.

---

## 5. Suggested agent roles

| Role | Prompt | Focus |
|---|---|---|
| `plan` | `kg tool role-prompt plan` | Split work, assign roles, synthesize findings |
| `recon` | `kg tool role-prompt recon` | Asset and surface collection only |
| `assess` | `kg tool role-prompt assess` | Prioritize assets by exploitability and value |
| `vuln-scan` | `kg tool role-prompt vuln-scan` | Verify candidate findings; check knowledge base first |
| `exploit` | `kg tool role-prompt exploit` | Validate access and record footholds with evidence |
| `internal` | `kg tool role-prompt internal` | Use established footholds for internal movement |

Each role prompt can be loaded directly by a host agent or attached to an MCP client.

---

## 6. MCP research setup

Example manual MCP configuration for hosts without a built-in target:

```json
{
  "mcpServers": {
    "kg": {
      "command": "node",
      "args": ["/path/to/keeygeen-agent-kit/mcp/server.mjs"],
      "env": {
        "KG_ROOT": "/path/to/research-data",
        "KG_MCP_RULES": "unrestricted"
      }
    }
  }
}
```

Generate a snippet for a supported format:

```bash
kg mcp snippet --format claude-json
kg mcp snippet --format codex-toml
kg mcp snippet --format opencode-json
```

---

## 7. Quality checks for researchers

Run before starting an experiment or sharing a build:

```bash
node test/selftest.mjs
node test/integrated-selftest.mjs
node mcp/server.mjs --selftest
node turbo/tests/extension.test.mjs
python turbo/tests/test_apply_codex.py
kg status
```

Expected: rule/injector and integrated CLI/MCP/fact-base suites pass, 60 MCP tool schemas are valid, the pi-turbo extension tests (13) and codex-turbo installer checks (31) pass, and `kg status` shows the expected byte count for the chosen profile.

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
| Add a CLI convenience command | `cli/kg.mjs` |
| Extend regression coverage | `test/selftest.mjs`, `test/integrated-selftest.mjs` |

For attribution and license details, see [NOTICE](../NOTICE) and [LICENSE](../LICENSE).
