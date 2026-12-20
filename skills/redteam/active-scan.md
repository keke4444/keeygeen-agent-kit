---
name: active-scan
description: Active port and service scanning (nmap/masscan), staying strictly inside the authorized scope
whenToUse: When asset liveness and open ports need confirming
role: recon
enabled: true
---

## Preconditions
1. Confirm the target CIDR is inside the authorized scope.
2. Confirm the current time window permits active scanning.

## Commands
- Fast liveness: `nmap -sn <cidr>`
- All ports (rate-limited): `nmap -sS -p- --min-rate 1000 -T4 <target> -oX runs/nmap-full.xml`
- Service versions: `nmap -sV -sC -p <ports> <target> -oX runs/nmap-svc.xml`

## Tools already staged locally (absolute paths; prefer them, do not hand-roll)
| Purpose | Command |
| --- | --- |
| Port scanning | `nmap` / `masscan` / `~/.dsh/redteam/toolkit/naabu/naabu` (SYN needs root, otherwise add `-scan-type c`) |
| Internal network sweep | `~/.dsh/redteam/toolkit/fscan/fscan` (skill fscan-intranet) |
| Internal mapping/fingerprinting | `~/.dsh/redteam/toolkit/gogo/gogo` (skill gogo-intranet) |
| HTTP probing (ProjectDiscovery) | `~/.local/bin/pd-httpx` (**note: `/usr/bin/httpx` is the Python httpx library CLI, not this one**) |
| Subdomain/resolution | `~/.dsh/redteam/toolkit/subfinder/subfinder`, `~/.dsh/redteam/toolkit/dnsx/dnsx` |
| POC scanning | `nuclei` (templates already under `~/.local/nuclei-templates`) |
| Directory brute force | `ffuf`, `~/.dsh/redteam/toolkit/dirsearch/dirsearch` |
| Tunnels | `~/.dsh/redteam/toolkit/suo5/suo5-linux-amd64`, `toolkit/chisel/chisel`, `toolkit/frp/{frpc,frps}` |
| Full inventory | `~/.dsh/redteam/toolkit/inventory.md`, `skill-tool-inventory.md` |

`setup.sh` does not download dirsearch. `inventory.md` is a documentation file; missing it does not mean the scanner is not installed. Windows and ARM builds are also not in the install script.

## Recording requirements
provenance = `active`, tool = `nmap`/`masscan`, record a scan_run.
