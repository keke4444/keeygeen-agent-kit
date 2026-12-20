# reverse — portable reverse-engineering and security-assessment skill library

This directory carries the portable MIT skill library from
[`zhaoxuya520/reverse-skill`](https://github.com/zhaoxuya520/reverse-skill)
via the DSH plugin package `dhicoc/dsh-reverse-skill`. The skill bodies,
references, scripts and precedent files are kept as published upstream; only
repository-relative path prefixes were normalized for the `skills/reverse/`
location (and the router skill gained integration notes). No skill content
was rewritten.

License: MIT (see `LICENSE`; `pentest-tools/src-hunter` is separately MIT,
see its own `LICENSE`).

## Entry points

| Use | Start here |
|---|---|
| Unclear domain / multi-step reverse task | `reverse-skill-router/SKILL.md` |
| Designated router/primary for a task | `INDEX.md`, `MASTER-ROUTING.md`, `routing.md`, `config/routing.json` |
| Working contract (scope, evidence, timeline) | `ops/` and `field-journal/anonymization.md` |
| Case handoff / evidence-graph review | `case-review/SKILL.md` |
| Source-audit and practical payload playbooks | `pentest-tools/SKILL.md` and `pentest-tools/src-hunter/SKILL.md` |

## Domain modules

`api-security`, `apk-reverse`, `attack-chain`, `binary-diff`,
`browser-automation`, `browser-extension-reverse`, `case-review`, `cloud-k8s`,
`code-audit`, `database-security`, `diagram-generator`, `digital-forensics`,
`docs-generator`, `dotnet-reverse`, `edr-bypass-re`, `email-security`,
`field-journal`, `firmware-pentest`, `ghidra-reverse`, `go-rust-reverse`,
`hardware-security`, `ida-reverse`, `identity-federation`, `js-reverse`,
`llm-security`, `macos-reverse`, `malware-analysis`, `mobile-reverse`,
`ot-ics`, `patch-diff-exploit`, `pentest-tools`, `protocol-reverse`,
`pwn-chain`, `radare2`, `radio-sdr`, `reverse-engineering`,
`supply-chain-security`, `thick-client`, `threat-hunting`,
`threat-intelligence`, `wifi-wireless`, `windows-ad`.

Two nested skills are kept in place to preserve upstream relative links:
`reverse-engineering/dsl-vm-reverse/` and `pentest-tools/src-hunter/`.

Support directories: `ops/` (scope/evidence/timeline contracts),
`field-journal/` (anonymized project journal and precedent files),
`references/` (community skill landscape and coverage map), `config/`
(routing table), `scripts/` (router, case initialization, evidence append,
tool bootstrap, tool-index refresh), `tool-index.md.template`.

## Relationship to the rest of keeygeen-workbench

- `skills/reverse/` is the broadest reverse-engineering library. The narrower
  `skills/pentest/reverse-engineering/` and `skills/ctf/ctf-reverse/` remain
  valid alternatives; pick one primary path and do not load overlapping
  playbooks at once.
- `skills/reverse/case-review/` and `ops/evidence-finding-path.md` describe
  the same Evidence -> Finding -> Path discipline as the repository's
  `data/evidence.mjs`, `orchestration/runtime.mjs` review gate and
  `KNOWLEDGE_METHODS.md`.
- `skills/ctf-sandbox/` (GPL-3.0, separate license) is the competition-track
  sidecar referenced by the router's CTF entry. `skills/ctf/` stays the
  repository's general CTF library.
- The DSH Cordis wrapper (`lib/`, `src/`, `package.json`, `port.py`), the
  KeeYGeeN bridge smoke skill (`keey-bridge-smoke`) and the GPL sidecar entry
  skill (`ctf-sandbox`) from the DSH package are not copied here: the first
  three are host/runtime plumbing and the GPL sidecar is vendored separately
  under `skills/ctf-sandbox/`.

## Notes

- `scripts/master-route.*`, `case-init.*`, `case-guard.*`, `append-evidence.*`,
  `bootstrap-reverse.*` and `refresh-tool-index.*` are upstream helper scripts
  for the router workflow. They are optional; the repository's own task board
  and fact-base tools work without them.
- `tool-index.md` is generated per machine and intentionally not committed.
  `tool-index.md.template` is the template.
- `field-journal/` entries are anonymized upstream; never add real target
  data, credentials, session tokens or historical challenge flags.
