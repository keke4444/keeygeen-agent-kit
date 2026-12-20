---
name: hack-skills-index
description: >-
  Index and loading guide for the 103-skill AI attack playbook pack (absorbed from yaklang/hack-skills, MIT).
  When a task involves deep attack technique across web/binary/mobile/internal network/cloud/cryptography, consult this index to locate the skill, then read its SKILL.md.
---

# hack-skills index: 103 deep-attack playbooks

**Source**: [yaklang/hack-skills](https://github.com/yaklang/hack-skills) (MIT). Its charter is "only the moves a base model usually does not know" — no `<script>alert(1)</script>`-level beginner content, everything is scenario-based advanced play.

**How to load**: each skill is its own directory with `SKILL.md` (the main playbook) plus companion docs (`SCENARIOS.md` real CVE scenarios / `*_TRICKS.md` advanced tricks). Read the files on demand:

```bash
# search skills by keyword
grep -rl "<keyword>" skills/hack-skills/*/SKILL.md | head
# read one skill
cat skills/hack-skills/<skill-name>/SKILL.md
```

**Install as a host skill (optional)**: `cp -r skills/hack-skills/<skill-name> ~/.dsh/skills/`; it appears in available_skills after the host restarts.

## Index by category

### P0 top-level routing (cross-reference against our own skills)
- `hack` (main entry) · `recon-for-sec` · `recon-and-methodology` · `attack-surface-mapping` · `api-sec` · `auth-sec` · `injection-checking`

### Web vulnerability depth
`xss-cross-site-scripting` (+ADVANCED_XSS_TRICKS/mXSS/DOMPurify bypass) · `sqli-sql-injection` · `nosql-injection` · `ssti-server-side-template-injection` · `xxe-xml-external-entity` · `ssrf-server-side-request-forgery` · `cmdi-command-injection` · `path-traversal-lfi` · `upload-insecure-files` · `deserialization-insecure` · `jndi-injection` · `expression-language-injection` · `xslt-injection` · `crlf-injection` · `open-redirect` · `clickjacking` · `csrf-cross-site-request-forgery` · `cors-cross-origin-misconfiguration` · `request-smuggling` · `http2-specific-attacks` · `web-cache-deception` · `websocket-security` · `graphql-and-hidden-parameters` · `dangling-markup-injection` · `prototype-pollution`(+advanced) · `type-juggling` · `csv-formula-injection` · `email-header-injection` · `http-host-header-attacks` · `http-parameter-pollution` · `race-condition` · `business-logic-vulnerabilities` / `business-logic-vuln` · `idor-broken-object-authorization` · `authbypass-authentication-flaws` · `file-access-vuln` · `insecure-source-code-management`

### Authentication / tokens / SSO
`jwt-oauth-token-attacks` · `api-auth-and-jwt-abuse` · `api-authorization-and-bola` · `oauth-oidc-misconfiguration` · `saml-sso-assertion-attacks` · `csp-bypass-advanced` · `subdomain-takeover` · `401-403-bypass-techniques` · `unauthorized-access-common-services`

### Internal network / lateral movement / AD
`active-directory-kerberos-attacks` · `active-directory-acl-abuse` · `active-directory-certificate-services` · `ntlm-relay-coercion` · `linux-lateral-movement` · `windows-lateral-movement` · `tunneling-and-pivoting` · `network-protocol-attacks` · `dns-rebinding-attacks` · `kubernetes-pentesting` · `container-escape-techniques`

### Privilege escalation / binary / kernel
`linux-privilege-escalation` · `windows-privilege-escalation` · `linux-security-bypass` · `macos-security-bypass` · `kernel-exploitation` · `heap-exploitation` · `stack-overflow-and-rop` · `format-string-exploitation` · `arbitrary-write-to-rce` · `binary-protection-bypass` · `sandbox-escape-techniques` · `browser-exploitation-v8` · `vm-and-bytecode-reverse` · `symbolic-execution-tools` · `anti-debugging-techniques` · `code-obfuscation-deobfuscation`

### Mobile
`android-pentesting-tricks` · `ios-pentesting-tricks` · `mobile-ssl-pinning-bypass`

### Cryptography
`hash-attack-techniques` · `rsa-attack-techniques` · `symmetric-cipher-attacks` · `classical-cipher-analysis` · `lattice-crypto-attacks` · `ghost-bits-cast-attack`

### AI / blockchain / other
`llm-prompt-injection` · `ai-ml-security` · `smart-contract-vulnerabilities` · `defi-attack-patterns` · `waf-bypass-techniques` · `reverse-shell-techniques` · `api-recon-and-docs` · `dependency-confusion` · `traffic-analysis-pcap` · `memory-forensics-volatility` · `steganography-techniques`

## Division of labour with local skills
- Local `skills/redteam/*.md` (25 files): **toolchain operation** — how to run ffuf/nuclei/fscan/chisel/Behinder, how to drive Kali.
- This pack's 103: **attack-technique playbooks** — advanced bypass inside one vulnerability class, real CVE scenarios, post-exploitation.
- In practice: spread the surface with the redteam skills first → hit a vulnerability class → open the matching playbook here and go deep.
