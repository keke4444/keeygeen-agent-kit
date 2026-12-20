---
name: redteam-attack-technique-map
description: Mapping from MITRE ATT&CK techniques to the skills this range already has, used to judge which stage you are in and which skill to call next, avoiding duplicate collection or a skipped stage
whenToUse: When you are handed a task in any of the five stages (recon/internet/boundary/internal/target) and need a concrete technique path plus the matching local skill
role: exploit
enabled: true
source: MITRE ATT&CK Techniques (3395 entries)
---

# ATT&CK technique → local skill map

## Reconnaissance (TA0043)

| Technique | Content | Local skill |
|---|---|---|
| T1595 | Active scanning | active-scan, nuclei-scan |
| T1592 | Gather target host information | web-fingerprint |
| T1590 | Gather network information (segments/routes/DNS) | passive-recon |
| T1589 | Gather identity information (emails/accounts) | passive-recon |
| T1593/T1596 | Search open websites/public intelligence | fofa-recon |

## Resource development and initial access (TA0001)

| Technique | Content | Local skill |
|---|---|---|
| T1190 | Exploit a public-facing application | nuclei-scan, unauth-exploit |
| T1133 | External remote services (exposed VPN/RDP/SSH) | credential-attack |
| T1078 | Valid accounts | credential-attack |
| T1566 | Phishing (only when authorized with a clear scope) | no default skill; assess separately |

## Discovery (TA0007)

| Technique | Content | Local skill |
|---|---|---|
| T1046 | Network service discovery | fscan-intranet, gogo-intranet |
| T1018 | Remote system discovery | fscan-intranet |
| T1082/T1016 | System information / network configuration discovery | shell-handler |
| T1087 | Account discovery | lateral-movement |

## Credential access (TA0006)

| Technique | Content | Local skill |
|---|---|---|
| T1110 | Brute force | credential-attack |
| T1552 | Credentials in insecure storage (config files/scripts/history) | credential-attack, unauth-exploit |
| T1003 | OS credential dumping | lateral-movement |

## Execution, persistence and privilege escalation

| Technique | Content | Local skill |
|---|---|---|
| T1059 | Command and script interpreter | shell-handler, webshell-toolkit |
| T1505.003 | Web Shell | webshell-toolkit |
| T1053 | Scheduled task | lateral-movement |
| T1543 | Service/daemon persistence | lateral-movement |
| T1068 | Exploit-based privilege escalation | no general skill; scope it per component |

## Lateral movement and command and control (TA0008 / TA0011)

| Technique | Content | Local skill |
|---|---|---|
| T1021 | Remote services (SMB/WinRM/SSH/RDP) | lateral-movement |
| T1570 | Lateral tool transfer | lateral-movement |
| T1090 | Proxy | frp-tunnel, cn-proxy-pool |
| T1572 | Protocol tunneling | chisel-tunnel, suo5-tunnel |
| T1071 | Application-layer protocol C2 | vps-reverse-shell, shell-handler |

## Collection and exfiltration (TA0009 / TA0010)

| Technique | Content | Local skill |
|---|---|---|
| T1005 | Data from the local system | shell-handler |
| T1560 | Archive collected data | shell-handler |
| T1041 | Exfiltration over a C2 channel | vps-reverse-shell |

## Stage-alignment discipline

1. Fix the current stage first (recon / internet / boundary / internal / target), then pick the technique; never skip stages and hit the internal network directly.
2. Every technique action must leave reviewable evidence (request, output, file); otherwise the step does not count as executed.
3. Tunnels and proxies are built only after a boundary foothold exists; building the tunnel is not the result — reaching the internal network and obtaining evidence is.
4. Techniques with no matching skill (T1566 phishing, T1068 privilege escalation) are not executed by default; they need their own scope confirmation and task.
