---
name: nuclei-scan
description: nuclei template-driven vulnerability scanning: 13,000+ templates covering CVEs, exposures, misconfigurations and default credentials; the mainstay for Nday and 1day detection
whenToUse: In the vulnerability-discovery stage, once a live asset list exists, for bulk Nday/1day detection; or when a component version is known and an existing template should be confirmed quickly
role: vuln-scan
enabled: true
---

# nuclei (template-driven vulnerability detection)

`nuclei` is the **mainstay** of the vulnerability-discovery stage: one command covers CVEs, exposures, misconfigurations, default credentials and unauthenticated access.
The local template library is already in place (paths below) — **do not go online to hunt for POCs again**.

## Local binary and templates

| Item | Value |
| --- | --- |
| Binary | `/usr/bin/nuclei` (v3.11.1) |
| Template library | `~/.local/nuclei-templates` (**13,742 templates**) |
| Template version | v10.4.9 (updated 2026-09-18) |
| Config | `~/.config/nuclei/config.yaml`, `.templates-config.json` |

Template distribution (cite by class in the report): `http/` 11,364 (of which `http/cves` 4,320, `http/misconfiguration` 981,
`http/vulnerabilities` 961, `http/exposures` 707, `http/default-logins` 307), `cloud/` 663, `file/` 447,
`network/` 282, `dast/` 251.

**Updating templates**: `nuclei -update-templates` (no more than once a week; after updating, run `-tl` first to confirm nothing broke).

## Basic usage

```bash
# 1) quick health check on one target (see what would match first, without actually firing)
nuclei -u https://target.example.com -severity critical,high,medium -rl 30 -c 15

# 2) bulk: a live-URL list exported from the asset store
nuclei -l runs/alive-urls.txt -severity critical,high -rl 50 -c 25 \
  -jsonl -o runs/nuclei-$(date +%m%d-%H%M).jsonl

# 3) specific templates (known component version → precise hits, high hit rate, low noise)
nuclei -u http://target:8080 -t http/cves/2021/CVE-2021-44228.yaml
nuclei -u http://target -t http/exposures/ -t http/default-logins/

# 4) bulk by tag
nuclei -l runs/alive-urls.txt -tags seeyon,weaver,panel,exposure -rl 20

# 5) only list the templates that would run (sends nothing; assess coverage first)
nuclei -l runs/alive-urls.txt -tags cve -tl
```

## Key flags (as used in this scenario)

| Flag | Effect | Recommendation |
| --- | --- | --- |
| `-rl` | requests per second cap | 30–50 internet-facing; drop to 5 once a WAF takes interest |
| `-c` | concurrent templates | 15–25; higher will knock over a small site |
| `-severity` | run only the given levels | an exercise only counts `critical,high` (medium/low are not results) |
| `-tags` / `-t` | template filtering | prefer these when there is a fingerprint lead; do not blast everything |
| `-jsonl -o` | structured output | **must land in `runs/`**; the report cites it |
| `-proxy` | go through a proxy | for noise reduction use `cn-proxy-pool`; **for internal targets go through the suo5 tunnel with `-proxy socks5://127.0.0.1:1080`** |
| `-H` | custom headers | carry Cookie/Token to test post-login functionality |
| `-duc` | disable the template update check | saves time on bulk runs |
| `-stats -si 30` | progress output | watch progress on long runs |

## Working with the knowledge base (search before firing; no duplicated work)

Before you start, `poc_search` (by CVE / component / version / body signature) — it searches two layers at once: **the local POC knowledge base + the local nuclei template library**.
On a hit, pull the full text with `poc_get` or go straight to `nuclei -t <template>`; only when both layers miss do you go online, and hand-rolling is the last resort.

Backfill proven new templates/EXPs into the knowledge base with `poc_add` (with `category` + `engagement` + `asset_target` + `verified` + `verified_note`, and this engagement's target details scrubbed).

## Noise reduction and self-protection (important)

1. **Dangerous tags are excluded by default**: `~/.config/nuclei/.nuclei-ignore` ignores `dos`, `local`, `fuzz`, `bruteforce`, `txt-service` —
   **never remove those ignores "to cover more"**; DoS templates kill production systems and take the whole exercise down with them.
2. **Probe before firing**: run one pass with `-severity critical,high` first; only go deeper on the actual hits, never full-blast from the start.
3. **Handling WAF/bans**: when blocked, drop `-rl` to 5, add `--delay 1s`, rotate the UA (`-H "User-Agent: ..."`), and when
   necessary rotate egress with the `cn-proxy-pool` skill; **if one target bans you more than 3 times, drop it immediately** (`asset_test` status=abandoned + blocked=true) and move to the next target.
4. **Stay off production peak hours**: templates in the scheduled-task or bulk-task class (anything that triggers a sync or a reindex) get validated on test/staging assets first.

## Output and recording (mandatory)

Record immediately after the run, **do not save it all for the end**:

1. Read `runs/nuclei-*.jsonl` and `vuln_add` each entry:
   - `title` (template name + match point), `severity`, `cve` (the template's `classification.cve-id`), `target` (**with the port**),
     `evidence` (matched output / response signature / matched-at), `confidence=confirmed` (a nuclei hit means it is confirmed at the response level),
     `gained` (what it gets you), `agent=vuln-scan`.
2. **Pair each confirmed vulnerability with an `http_evidence_add`**: request line + Host + key headers + response digest (the template's `curl-command` field can be used directly).
3. `chain_add` every key action: `stage_code=recon` or `internet`,
   with `tool` holding **the literal command** (e.g. `nuclei -l runs/alive-urls.txt -severity critical,high -rl 50 -jsonl -o runs/nuclei-0918.jsonl`),
   and `result` an output digest (e.g. `3 hits: CVE-2023-xxxx (critical)…`).
4. Right after testing an asset, write back with `asset_test`: `status` (testing/tested/no_surface/blocked), `test` (appended conclusion), `surface` (what is still untested).
5. **Only record valuable surface**: unrelated information disclosure, version exposure, CORS/CSRF, SSL and response-header issues **get at most one line as an exclusion verdict** — do not dig in, do not re-run.

## Common pitfalls

| Symptom | Cause | Handling |
| --- | --- | --- |
| Zero hits | the target is not HTTP, or the templates were ignored | add `-tl` to see which templates actually ran; check protocol `-t http/` vs `network/` |
| Many `could not resolve` | dead links in the URL list | filter for liveness first with `pd-httpx`: `pd-httpx -l all.txt -o alive-urls.txt -silent` |
| A pile of low/info hits | severity was not limited | add `-severity critical,high,medium` |
| The target fell over | concurrency too high / a dos template ran | lower `-rl`/`-c`; confirm the ignore file was not modified |
| Internal targets unreachable | the tunnel was not used | add `-proxy socks5://127.0.0.1:<suo5 port>` (skill `suo5-tunnel`) |
