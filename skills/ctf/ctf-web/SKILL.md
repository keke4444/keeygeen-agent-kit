---
name: ctf-web
description: Provides deep web exploitation guidance for CTF challenges. Use when the target is primarily an HTTP application, API, browser client, template engine, auth flow, file handling surface, or WebSocket-backed service. Covers recon, routing, tool usage, injection, auth bypass, parser discrepancies, chain building, and the handoff to ctf-web-privesc after Web RCE, readflag/getflag, disable_functions, open_basedir, or local flag permission barriers.
license: MIT
compatibility: Requires filesystem-based agent with bash, Python 3, curl, and typical Kali tooling. Prefer Linux-native commands and install missing tools with apt/pip/go when necessary.
allowed-tools: Bash Read Write Edit Glob Grep Task WebFetch WebSearch
metadata:
  user-invocable: "false"
---

# CTF Web Exploitation

## Kali / CHYing-agent Usage

When this skill is used inside CHYing-agent on Kali Linux:

- Prefer bash, python3, apt, and native Kali tools.
- Translate Windows/PowerShell examples to Linux equivalents before execution.
- Treat the current challenge workdir under `/root/agent-work/ctf/` as the default input/output directory.
- Use `/tmp/` for temporary files.
- If a referenced tool is unavailable, install the Linux package or use an equivalent Kali tool.
- When exploiting a remote Web app, prefer non-destructive output channels: command stdout, HTTP response body, `/tmp/` files, or a new disposable file under an already-writable upload/cache path. Do not overwrite application source files such as `app.py`, `index.php`, config files, or templates unless you have no other route to read the flag and the action is explicitly reversible.
- When you obtain Web code execution, PHP backdoor access, `disable_functions` bypass clues, `open_basedir` barriers, `/readflag`/`/getflag`, or proof that the flag is a local file requiring higher privileges, stop expanding pure web tests and hand off to `ctf-web-privesc`.
- Do not switch to reverse/pwn just because `/readflag` or `/getflag` is an ELF. Treat it as a flag-reading helper unless the challenge gives clear binary-vulnerability evidence.

## Mission

This skill is for executing a single Web line deeply and efficiently:

1. Map the application and trust boundary
2. Confirm the highest-value primitive
3. Turn the primitive into file read, auth bypass, code execution, or internal reachability
4. If Web RCE or a local flag permission barrier is achieved, pivot to `ctf-web-privesc`

Do not use this skill as a general-purpose dumping ground for unrelated categories. If the real bottleneck becomes binary memory corruption, cryptography, file recovery, or malware behavior, pivot.

## Operating Modes

### Mode 1: Fast Orientation

Use when the app is fresh and you need to establish the attack surface quickly:

- Fetch headers and body
- Read HTML and linked JS
- Identify framework, auth pattern, data flow, and obvious hidden endpoints
- Capture one normal request/response pair for each major feature

### Mode 2: Tool-Driven Recon

Use when you already know the target is Web and need structured probing:

- URL/title/status survey
- route discovery
- content discovery
- low-noise template scanning
- focused automation for repeated parameter testing

### Mode 3: Vulnerability Deep Dive

Use when the bug family is already likely:

- SQLi
- XSS
- SSRF
- SSTI
- RCE / command execution
- auth/authz bypass
- JWT/session forgery
- upload or parser abuse
- business logic

## Internal Execution Layers

This skill absorbs the useful parts of the former `strix-*` layout but keeps a single Web entrypoint.

### Layer A: Fast recon

Use these actions first:

```bash
curl -sI https://target.com
curl -s https://target.com/robots.txt
curl -s https://target.com/ | head -120
curl -s https://target.com/app.js | head -80
```

If available, prefer:

```bash
httpx -title -tech-detect -status-code -follow-host-redirects -u https://target.com
katana -u https://target.com -jc -kf all -d 2
ffuf -u https://target.com/FUZZ -w wordlist.txt -mc all -fs 0
```

### Layer B: High-value quick tests

Prioritize:

1. Authentication and session handling
2. Authorization / IDOR / hidden privilege transitions
3. SQLi / SSTI / SSRF / RCE / upload
4. Internal APIs, admin bots, export/import, preview/render, webhook features
5. WebSocket / terminal / xterm.js / WSS flows

### Layer C: Deep-dive references

Read only the matching docs, not everything:

- [sql-injection.md](sql-injection.md) and [database_query_patterns.md](database_query_patterns.md)
- [server-side.md](server-side.md), [server-side-2.md](server-side-2.md), [server-side-advanced.md](server-side-advanced.md), [server-side-advanced-2.md](server-side-advanced-2.md), [server-side-advanced-3.md](server-side-advanced-3.md), [server-side-advanced-4.md](server-side-advanced-4.md)
- [server-side-exec.md](server-side-exec.md) and [server-side-exec-2.md](server-side-exec-2.md)
- [server-side-deser.md](server-side-deser.md) and [object_mapper_logic.md](object_mapper_logic.md)
- [client-side.md](client-side.md) and [client-side-advanced.md](client-side-advanced.md)
- [auth-and-access.md](auth-and-access.md), [auth-and-access-2.md](auth-and-access-2.md), [auth-jwt.md](auth-jwt.md), [auth-infra.md](auth-infra.md)
- [node-and-prototype.md](node-and-prototype.md)
- [core_input_processing.md](core_input_processing.md), [dynamic_module_processing.md](dynamic_module_processing.md), [service_interaction_patterns.md](service_interaction_patterns.md)
- [cves.md](cves.md), [web3.md](web3.md), [field-notes.md](field-notes.md)

## Tool Guidance

### Python packages

```bash
python3 -m pip install --user sqlmap flask-unsign requests
```

### Kali packages

```bash
apt update
apt install -y hashcat jq curl ffuf nuclei httpx-toolkit
```

### Go tools when Kali package is missing

```bash
go install github.com/projectdiscovery/httpx/cmd/httpx@latest
go install github.com/projectdiscovery/katana/cmd/katana@latest
go install github.com/ffuf/ffuf/v2@latest
```

### Manual tooling

- `ysoserial` for Java deserialization payloads
- `sqlmap` for repeated parameter automation after you have a plausible injection point
- `nuclei` for low-noise validation when banners, versions, or behavior strongly suggest a known issue

## Standard Workflow

### Step 1: Boundary detection

Answer these first:

- Is the real boundary browser-only, backend-only, mixed app, or auth flow?
- Is the flag likely in browser state, an API response, a local file, a DB row, or an internal service?
- Which component trusts user input: template engine, serializer, URL fetcher, file path parser, background job, browser bot?

### Step 2: Surface mapping

- Read HTML, inline scripts, and JS bundles before guessing endpoints
- Compare UI-submitted fields with what the backend accepts
- Enumerate hidden routes from JS, source maps, comments, alternate methods, and API conventions
- Check obvious helpers: `/robots.txt`, `/.git/`, `/.env`, `/debug`, `/admin`, `/sitemap.xml`, `/.well-known/`

### Step 3: Bug family selection

Pick the smallest plausible primitive first:

- read one file
- leak one token
- forge one session
- trigger one bot visit
- call one internal endpoint
- upload one controlled file

Only after the primitive works should you build the full exploit chain.

### Step 4: Route to the matching deep reference

- SQL errors, filtering oddities, second-order behavior -> `sql-injection.md`, `database_query_patterns.md`
- templating, parser bugs, XXE, SSRF, command exec -> `core_input_processing.md`, `server-side*.md`
- upload, polyglots, wrappers, deserialization-adjacent execution -> `dynamic_module_processing.md`, `server-side-exec*.md`, `server-side-deser.md`
- XSS, DOM, CSP, admin bot, browser exfil -> `client-side*.md`
- session, JWT, OAuth/SAML, hidden admin routes -> `auth-*.md`
- Node, prototype pollution, JS sandboxes -> `node-and-prototype.md`

### Step 5: Web flag handoff

Immediately hand off to `ctf-web-privesc` if any of these occur:

- interactive shell or command execution confirmed
- writable filesystem and local execution path
- `/readflag`, `/getflag`, PHP helper, `disable_functions`, `open_basedir`, Imagick, `LD_PRELOAD`
- proof that the flag is a local file requiring privilege escalation

Use `ctf-linux-privesc` only after you have a stable full Linux shell and the task has become ordinary local privilege escalation. Use `ctf-binary-privesc` only when the helper itself has clear binary-vulnerability evidence.

## High-Value Recon Checks

- Read a normal request/response pair for every major feature before fuzzing.
- Compare JSON, form, multipart, and XML behavior on the same route.
- Test alternate verbs on interesting endpoints.
- Treat upload, preview, import, export, webhook, PDF rendering, and admin review as multipliers.
- If xterm.js, terminal widgets, WebSocket URLs, or browser-only cookies appear, prioritize browser/WSS evidence extraction instead of blind REST enumeration.

## Quick Start Commands

```bash
# Basic recon
curl -sI https://target.com
curl -s https://target.com/robots.txt
curl -sv https://target.com/api 2>&1 | head -80

# Fast route discovery
ffuf -u https://target.com/FUZZ -w wordlist.txt -mc all -fs 0
katana -u https://target.com -jc -kf all -d 2

# Tech fingerprint
httpx -title -tech-detect -status-code -follow-host-redirects -u https://target.com

# SQLi quick validation
sqlmap -u "https://target.com/page?id=1" --batch --dbs

# JWT decode
echo '<token>' | cut -d. -f2 | base64 -d 2>/dev/null | jq .

# Flask cookie
flask-unsign --decode --cookie '<cookie>'

# SSTI probes
curl "https://target.com/page?name={{7*7}}"
curl "https://target.com/page?name={{config}}"
```

## Common Chain Shapes

- Recon -> hidden route -> auth bypass -> internal file read -> token or flag
- XSS or HTML injection -> admin bot -> privileged action -> secret leak
- Traversal or upload -> source/config leak -> secret recovery -> session forgery
- SSRF -> metadata or internal API -> credential leak -> code execution
- SQLi -> credential bypass -> second-stage template or upload abuse
- WebSocket terminal -> parameter extraction -> shell access -> `ctf-web-privesc` or `ctf-linux-privesc` depending on shell quality

## Pivot Rules

- If the target is a native binary, custom VM, or firmware image supplied as the challenge core, switch to `/ctf-reverse`.
- If the hard part becomes memory corruption, a SUID program vulnerability, kernel exploitation, or sandbox escape after HTTP access, switch to `/ctf-binary-privesc` or `/ctf-pwn`.
- If the real obstacle is JWT math, signature forgery, or custom crypto, switch to `/ctf-crypto`.
- If the challenge turns into log/PCAP/artifact recovery, switch to `/ctf-forensics`.
- If you already have Web execution and now need to read a local root-only flag, switch to `/ctf-web-privesc`.

## Common Flag Locations

- Files: `/flag.txt`, `/flag`, `/app/flag.txt`, `/home/*/flag*`
- Environment and process state: `/proc/self/environ`, debug dumps, process arguments
- Database rows named `flag`, `flags`, `secret`
- Internal-only HTTP responses, exports, admin panels
- Browser state, hidden DOM, JS state objects, source maps
