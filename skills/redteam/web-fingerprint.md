---
name: web-fingerprint
description: Web service fingerprinting: framework, middleware, CMS, component versions
whenToUse: When an HTTP/HTTPS service has been found and its stack needs identifying
role: recon
enabled: true
---

## Method
1. Response headers: `Server`, `X-Powered-By`, `Set-Cookie` signatures.
2. Page features: favicon hash, static asset paths, error pages, robots.txt.
3. Active probing: the nuclei tech-detection template `nuclei -u <url> -tags tech`; for HTTP liveness plus a stack summary use `~/.local/bin/pd-httpx -l urls.txt -tech-detect -title -status-code -web-server` (**the ProjectDiscovery build requires pd-httpx; `/usr/bin/httpx` is the Python library CLI**).
4. For bulk fingerprinting across large segments use the `gogo-intranet` skill (`gogo -i <cidr> -p top2 -v --af`; active fingerprinting needs `-v`).
5. Version comparison: infer product and version from the fingerprint to prepare for vulnerability testing.

## Recording requirements
Write into the fingerprint table: category (framework/middleware/CMS/component), vendor, product, version, evidence.
