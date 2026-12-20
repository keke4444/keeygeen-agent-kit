---
name: passive-recon
description: Passive reconnaissance: no contact with the target host, public data sources only
whenToUse: When target asset intelligence must be gathered without exposing yourself
role: recon
enabled: true
---



## Data sources
- Certificate transparency logs (crt.sh): `curl -s "https://crt.sh/?q=%25.<domain>&output=json" | jq -r '.[].name_value' | sort -u`
- DNS records: `dig +short <domain> A/AAAA/MX/TXT/NS`
- whois: registrant, netblock, ASN
- Search engines and code hosting platforms: leaked subdomains, keys, internal addresses
- Public port-mapping data (Shodan/Censys/FOFA, etc.; an authorized API is required)

## Recording requirements
Call asset_add for every finding, with provenance fixed to `passive` and the concrete data source in tool.

