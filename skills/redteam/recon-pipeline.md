---
name: recon-pipeline
description: ProjectDiscovery reconnaissance pipeline: subfinder→dnsx→naabu→httpx→katana, laying out a domain's asset surface in one go
whenToUse: In the reconnaissance stage, once a domain or organisation name is known, systematically unroll subdomains → resolution → ports → liveness → pages and endpoints
role: recon
enabled: true
---

# External reconnaissance pipeline (ProjectDiscovery)

Turning "one domain" into "a live asset list with titles, stacks and ports" is the standard reconnaissance move.
The four tools have a **fixed order**: enumerate subdomains → resolve → probe ports → judge liveness → finally harvest pages and endpoints.

## Local tools

| Tool | Path | Version | Role |
| --- | --- | --- | --- |
| subfinder | `$DSH_HOME/redteam/toolkit/subfinder/subfinder` | v2.16.0 | passive subdomain enumeration (multi-source aggregation) |
| dnsx | `$DSH_HOME/redteam/toolkit/dnsx/dnsx` | v1.3.1 | bulk resolution, DNS brute force, wildcard filtering |
| naabu | `$DSH_HOME/redteam/toolkit/naabu/naabu` | v2.6.1 | high-speed port scanning (SYN needs root, otherwise `-scan-type c`) |
| httpx | `$DSH_HOME/redteam/toolkit/httpx/httpx` (wrapper `~/.local/bin/pd-httpx`) | v1.12.0 | HTTP liveness/title/stack/status code |
| katana | ❌ not installed (for crawling use the `browser-automation` skill) | — | crawl pages and endpoints |
| ksubdomain | `$DSH_HOME/redteam/toolkit/ksubdomain/ksubdomain` | v0.7 | stateless subdomain brute force (faster than dnsx brute force) |
| OneForAll | `$DSH_HOME/redteam/toolkit/oneforall/OneForAll-0.4.5/` (source, needs a `.venv`) | v0.4.5 | the all-in-one subdomain collector (big wordlists, slow but thorough) |

> ⚠️ **`/usr/bin/httpx` is the Python httpx library CLI, not ProjectDiscovery's** — use `pd-httpx` or the absolute path.

## Standard pipeline

```bash
mkdir -p runs
TK=$DSH_HOME/redteam/toolkit
D=example.com

# (1) subdomain enumeration (passive, multi-source)
$TK/subfinder/subfinder -d $D -all -silent -o runs/subfinder-$D.txt
# supplement: stateless brute force (when a wordlist exists)
# $TK/ksubdomain/ksubdomain -d $D -f /usr/share/seclists/Discovery/DNS/subdomains-top1million-20000.txt

# (2) wildcard filtering + resolution liveness (dnsx strips wildcard noise; this step matters)
cat runs/subfinder-$D.txt | $TK/dnsx/dnsx -silent -a -resp -o runs/dnsx-$D.txt
awk '{print $1}' runs/dnsx-$D.txt | sort -u > runs/alive-domains-$D.txt

# (3) port scanning (top100 for a quick pass first, then full range on live hosts)
$TK/naabu/naabu -l runs/alive-domains-$D.txt -top-ports 100 -silent -o runs/naabu-$D.txt
# full range (slow; only once you are sure it is in scope): -p - -rate 1000

# (4) HTTP liveness and fingerprint (title/status code/stack/web server)
$TK/httpx/httpx -l runs/alive-domains-$D.txt -ports 80,443,8080,8443,8000,8888,9000 \
  -title -status-code -tech-detect -web-server -follow-redirects -silent \
  -json -o runs/httpx-$D.jsonl

# (5) assemble the asset inventory (the URL list feeds directory brute force / vulnerability scanning)
python3 - <<'PY'
import json
out=set()
for line in open('runs/httpx-'+'$D'+'.jsonl'):
    try: j=json.loads(line)
    except: continue
    if j.get('url'): out.add(j['url'])
open('runs/alive-urls.txt','w').write('\n'.join(sorted(out)))
print('live URLs:', len(out))
PY
```

## Single-command cheat sheet (when the whole pipeline is overkill)

```bash
# subdomains only
$TK/subfinder/subfinder -d example.com -all -silent

# live URLs only (domain list already in hand)
pd-httpx -l domains.txt -silent -o alive.txt

# ports only (single IP, full range)
nmap -sS -p- --min-rate 1000 -T4 1.2.3.4 -oX runs/nmap-1.2.3.4.xml   # skill active-scan
$TK/naabu/naabu -host 1.2.3.4 -p - -rate 1000 -silent
```

## Division of labour with other skills

| Scenario | Use |
| --- | --- |
| Organisation name/domain → internet asset surface (including unfiled and same-entity assets) | **`fofa-recon`** (mapping; finds the most) |
| Domain → subdomains → liveness → fingerprint | **this skill** (pipeline, standardized) |
| No contact with the target (purely passive) | `passive-recon` (crt.sh/dig/whois) |
| Large internal segments | `gogo-intranet` (**do not use this skill on internal networks**) |
| SPA/JS-rendered pages, endpoint inventories | `browser-automation` / `kimi-webbridge` |
| Live host ports/service versions | `active-scan` (nmap/masscan) |

**Recommended order**: `fofa-recon` spreads the surface (the organisation's full asset picture) → this skill runs the pipeline per domain (liveness and fingerprints) → `active-scan` pins versions on the priority IPs.

## Discipline

1. **Only test targets inside the authorized scope**: naabu full-range and ksubdomain brute force are **active** actions; confirm they are in scope first.
2. **Rate-limit**: start at `naabu -rate 1000`; `subfinder` without `-all` uses passive sources only and is quieter (and burns less quota).
3. **Wildcards**: `dnsx` filters them; if the results show many random subdomains on the same IP, the target has a wildcard — switch to `-wd` or a different brute-force wordlist.
4. **API keys (optional enhancement)**: `subfinder` reads `~/.config/subfinder/provider-config.yaml` to attach
   sources like Shodan/Censys/VirusTotal (**the user must supply the keys**; see skill `redteam-setup`); free sources work without keys.

## Output and recording (mandatory)

1. **`asset_add` line by line**: `target` (domain/IP), `names` (domain), `ports` (with `url=host`, `title`, `product=server`),
   `provenance=passive` (subfinder/dnsx stage) or `active` (naabu/httpx active probing), `tool` (the concrete tool name).
2. **/24 segments are created automatically** (`asset_add` handles it) → use `asset_link` to build the
   `resolves` (domain→IP) and `contains` (segment→IP) relations, forming the graph (skill `asset-correlation`).
3. `chain_add` every stage: `stage_code=recon`, with `tool` holding the literal command and `result` a count digest
   (e.g. `subfinder 42 subdomains → dnsx 31 live → naabu 87 open ports → httpx 19 live sites`).
4. **Flag edge assets explicitly**: test/staging environments (test/dev/uat/pre/staging), legacy systems, non-standard ports,
   sites on the same segment/IP but outside the registered entity — put them in `note`; these are the high-priority targets in asset triage.
5. When reporting to the lead, **give numbers**: subdomain count / live IP count / open port count / live site count / how many of those are high priority.
