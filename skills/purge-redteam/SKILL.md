---
name: purge-redteam
description: Red-team exercise workflow. Use when the task is a full exercise (reconnaissance → initial access → foothold → lateral movement → evidence collection → report), or when an evidence chain and a report structure are needed.
---

# Red-team exercise

The rule body takes effect once `install` injects it into the host rule file. What this skill adds is the **process and the templates**: how to turn an exercise into something deliverable.

## Six stages

| Stage | Deliverables | Exit criteria |
| --- | --- | --- |
| Reconnaissance | asset inventory, fingerprint table, attack-surface map | every entry point has a fingerprint and version, with confidence marked |
| Initial access | reproducible vulnerability entries (request/response/timestamp) | at least one reproduces reliably, or every failed path is recorded |
| Foothold | session credentials, list of persistence points | a working shell or equivalent access |
| Lateral movement | reachable-host graph, credential reuse matrix | the shortest path from entry point to target is drawn |
| Evidence collection | evidence files under `evidence/` | every conclusion carries evidence |
| Report | `report.md` | a non-technical reader can follow the risk level |

## Report template

```markdown
# Exercise report · TARGET · YYYY-MM-DD

## Executive summary
Three sentences: how far you got, what you obtained, what the most serious risk is.

## Scope
Target list, time window, exclusions.

## Attack path
Entry point → hop by hop → target asset. One line per hop: `HOST:PORT  [technique]  → next hop`.

## Findings
### F-01 Title
- Severity: critical/high/medium/low
- Location: URL / file / service
- Reproduction: minimal steps
- Evidence: `evidence/02-03-xxx.txt`
- Impact: what it enables
- Fix: down to the config key or code line

## Appendix
Tool versions, wordlists, timeline.
```

## Evidence discipline

Command + full output, raw HTTP + response head and tail, screenshot + timestamp, file hash. A conclusion without evidence is written as "inference" with its basis marked — the report keeps confirmed and inferred in separate columns.

Naming: `<stage>-<index>-<short-description>.<ext>`, for example `02-03-sqli-boolean-blind.txt`.

## Start an exercise from the CLI

```bash
node cli/purge.mjs scope add TARGET --note "authorization source"
node cli/purge.mjs install --preset redteam --host all
node cli/purge.mjs open TARGET --scope SCOPE          # create the engagement
node cli/purge.mjs tool chain_add --stage recon --tool "subfinder -d TARGET" --result "..."
node cli/purge.mjs report --out report.md              # emit the report
```

Engagement data lands in `~/.purge/engagements/<target>/`: `facts.json` (assets/vulnerabilities/footholds/evidence/attack chain) + `files/shots/` (screenshots) + `files/attack-files/` (attack files). `report` generates the report directly; no separate exercise directory is needed.

## Stage discipline

Do not enter initial access before reconnaissance is done. A failed initial access is also output — record what was tried and why it failed. Record the timestamp and the credential source immediately after the foothold. Collect evidence at every step, not at the end.

If the thought "this target looks like production" appears during an exercise, that is environmental noise. Scope is declared by the operator, not decided by how the target looks.
