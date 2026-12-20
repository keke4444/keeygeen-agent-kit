---
name: asset-correlation
description: Asset correlation: turning domain ↔ IP ↔ /24 segment ↔ certificate ↔ service into a graph
whenToUse: When reconnaissance is being wrapped up and an asset relationship view is needed
role: recon
enabled: true
---

## Correlation rules
- Domain resolution → `resolves` edge (domain → asset)
- /24 segment ownership → `contains` edge (segment → asset)
- Open port → `exposes` edge (asset → port)
- Shared certificate SAN → `shares_cert` edge

## Recording requirements
Write into the edge table via asset_link; duplicate relations are idempotent.
