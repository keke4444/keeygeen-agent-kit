# ctf-sandbox — competition sandbox orchestration track skills

This directory carries the **CTF-Sandbox-Orchestrator** sidecar skill set
from the same `dsh-reverse-skill` package (`zhaoxuya520/reverse-skill`,
packaged by `dhicoc/dsh-reverse-skill`).

License: **GPL-3.0** (see `LICENSE` in this directory). This directory is a
separate, self-contained work distributed alongside the Apache-2.0
keeygeen-workbench code; it is not relicensed under Apache-2.0. Keep its `LICENSE`
file with any copy of this directory.

## Layout

- `ctf-sandbox-orchestrator/SKILL.md` — single entrypoint for CTF, AWD and
  sandbox competition tasks. It establishes the sandbox model, keeps one
  minimal end-to-end path and routes to the narrowest child skill.
- `competition-*/SKILL.md` — 41 downstream-only specializations (each with
  its `references/` notes): web/runtime/routing, GraphQL, WebSocket,
  request normalization, template rendering, queues, file parsers, ZIP
  archives, reverse/pwn, malware config, firmware layout, PCAP/protocol
  replay, crypto/mobile, stego/media, Android/iOS runtimes, prompt
  injection, agent/cloud, k8s control plane, container escape, SSRF metadata
  pivot, supply chain, Windows/AD/identity tracks (AD CS, Kerberos
  delegation, DPAPI, LSASS ticket material, relay coercion, identity
  federation, OAuth/OIDC, JWT claim confusion), mailbox abuse, browser
  persistence, Linux credential pivot, race-condition state drift, forensic
  timeline.

Use `ctf-sandbox-orchestrator` as the entry; load a `competition-*` skill
only after the evidence surface is clear. The upstream `agents/openai.yaml`
metadata files were omitted because they are OpenAI Agents SDK packaging
metadata and are not used by any host adapter here.

## Relationship to the rest of keeygeen-workbench

- `skills/ctf/` remains the repository's general CTF methodology library
  (37 modules from `skills_ctf_full`).
- `skills/reverse/` is the MIT reverse-engineering library whose router
  points CTF/sandbox tasks here.
- `skills/shared/knowledge-retrieval/` and `skills/shared/verification-ledger/`
  apply to these tracks as well: retrieve with pointers, read the source,
  keep candidate and verified states separate, never reuse historical flags.
