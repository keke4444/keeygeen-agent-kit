---
name: dir-bruteforce
description: Directory and file brute force: admin panels, backup files, config leaks, source and VCS exposure (ffuf/feroxbuster/dirsearch/gobuster)
whenToUse: When a web service is confirmed live but the fingerprint gives no direct Nday lead; when hidden paths must be found — admin panels, backups, configs, source, upload points
role: vuln-scan
enabled: true
---

# Directory and file brute force (the mainstay for finding entry points)

**In real work most entry points are not broken in through a CVE — they are found by directory brute force**: the admin panel `/admin`, a backup `www.zip`, a config `.env`,
source `.git/`, API docs `swagger-ui.html`, an upload point, a debug page, an actuator/druid console.
This skill covers the four tools already staged here; **do not use only one** — their wordlists and verdict logic differ and complement each other.

## Local tools

| Tool | Path | Version | Characteristics |
| --- | --- | --- | --- |
| **feroxbuster** | `/usr/bin/feroxbuster` | 2.13.1 | Rust; strongest at recursive brute force, follows directory depth automatically; **first choice** |
| **ffuf** | `/usr/bin/ffuf` | 2.1.0-dev | fastest and most flexible; multiple wordlists / vhost / parameter fuzzing |
| **dirsearch** | `$DSH_HOME/redteam/toolkit/dirsearch/dirsearch` | v0.5.0 | Python. `setup.sh` does not download it; place it at that path yourself |
| **gobuster** | `/usr/bin/gobuster` | — | light and steady; dir/dns/vhost modes |

## 1. feroxbuster (first choice: recursion + automatic filtering)

```bash
feroxbuster -u https://target.example.com \
  -w /usr/share/seclists/Discovery/Web-Content/raft-large-directories.txt \
  -x php,asp,aspx,jsp,html,js,zip,tar.gz,bak,sql,txt,xml,json,config \
  -d 3 -t 30 --rate-limit 80 --timeout 10 \
  --filter-status 404 --filter-size 0 \
  -o runs/ferox-target.txt --json -o runs/ferox-target.json
```

Key points: keep `-d 3` (recursion depth) modest; `--rate-limit` lets the server breathe; the `-x` suffix list must include **backup and config** extensions.

## 2. ffuf (fastest; multiple wordlists / vhost / parameters)

```bash
# directories and files (two passes: directories first, then add suffixes under the hits)
ffuf -u https://target/FUZZ -w /usr/share/seclists/Discovery/Web-Content/raft-medium-directories.txt \
  -mc 200,204,301,302,307,401,403,500 -fc 404 -t 40 -rate 80 -timeout 10 \
  -o runs/ffuf-dir.json -of json

# sensitive files (backups/configs/source/keys)
ffuf -u https://target/FUZZ -w /usr/share/seclists/Discovery/Web-Content/quickhits.txt \
  -mc all -fc 404 -t 40 -o runs/ffuf-quick.json -of json

# vhost discovery (several sites on one IP; edge assets often surface here)
ffuf -u https://target/ -H "Host: FUZZ.example.com" \
  -w /usr/share/seclists/Discovery/DNS/subdomains-top1million-20000.txt \
  -fs 0 -mc all -t 50 -o runs/ffuf-vhost.json -of json
```

## 3. dirsearch (broad wordlists; good for filling gaps)

```bash
$DSH_HOME/redteam/toolkit/dirsearch/dirsearch \
  -u https://target.example.com -e php,asp,aspx,jsp,zip,bak,txt,sql,json \
  --random-agent -t 30 --delay 0.1 --exclude-status 404 \
  -r -R 3 --format json -o runs/dirsearch-target.json
```

## 4. gobuster (lightweight fallback)

```bash
gobuster dir -u https://target -w /usr/share/seclists/Discovery/Web-Content/common.txt \
  -x php,asp,aspx,jsp,zip,bak -t 30 -k -o runs/gobuster-target.txt
```

## Wordlists (already local; prefer these)

| Purpose | Path |
| --- | --- |
| Large directory list | `/usr/share/seclists/Discovery/Web-Content/raft-large-directories.txt` |
| Medium directory list | `/usr/share/seclists/Discovery/Web-Content/raft-medium-directories.txt` |
| Common files | `/usr/share/seclists/Discovery/Web-Content/common.txt` |
| Sensitive files (quickhits) | `/usr/share/seclists/Discovery/Web-Content/quickhits.txt` |
| Subdomains (for vhost) | `/usr/share/seclists/Discovery/DNS/subdomains-top1million-20000.txt` |

Wordlist directories: `/usr/share/seclists`, `/usr/share/wordlists`. **When a wordlist is missing**, build a small one from the
organisation's own vocabulary already gathered in `credential_list` (brand names, pinyin abbreviations) — a targeted wordlist usually hits more than a big generic one.

## High-value hits (follow any hit all the way)

| Hit | Next step |
| --- | --- |
| `/admin`, `/manage`, `/login`, admin paths | hand to the account/authorization route: default or weak credentials (skill `credential-attack`) |
| `.git/`, `.svn/`, `.env`, `config.php.bak`, `www.zip`, `web.rar` | **source and config leak**: pull it and look for database connection strings, keys, hardcoded accounts → `credential_add` |
| `swagger-ui.html`, `/v2/api-docs`, `/openapi.json` | extract the full endpoint inventory → unauthenticated-access and broken-access-control probing (skill `unauth-exploit`) |
| `actuator`, `druid`, `/console`, `/jmx` | unauthenticated consoles, often a direct route to RCE or the database |
| upload points, import, backup restore, template/report designers | hand to the exploitation role to chain into getshell |
| `.ssh/`, `id_rsa`, `*.pem`, `*.jks` | private key leak → try logging in directly (`ssh -i`) |

## Noise reduction and self-protection

1. **Filter soft 404s first**: request a random nonexistent path, note the status code and response length, and use it for `--filter-size` / `-fs`.
2. **Rate-limit**: start at `-rate 80` / `--delay 0.1` / `-t 30`; when a WAF blocks you (a flood of 403/429), drop to 5–10 req/s.
3. **Leave dangerous paths alone**: never brute force paths that change state such as `/logout`, `/reboot`, `/shutdown`, `/delete*`, `/reset*`;
   exclude them when a wordlist contains them (they cause outages and an exercise gets no credit for them).
4. **Banned more than 3 times → drop** the asset (`asset_test` status=abandoned + blocked=true) and move on.
5. **Internal targets go through the tunnel**: feroxbuster `--proxy socks5://127.0.0.1:1080`, ffuf `-x socks5://127.0.0.1:1080`
   (skill `suo5-tunnel`).

## Output and recording (mandatory)

1. **A hidden path alone is not a result**, but **every path that yields something must be recorded**:
   - an admin panel / upload point / API docs → write it into that asset's `asset_test` `surface` (appended), handed to the next discovery/exploitation action;
   - leaked source / config / keys / credentials → `credential_add` (`source=config leak`, `tool` holding the path and command, plaintext in `secret_value`);
   - an unauthenticated reachable endpoint or console → straight `vuln_add` (with `evidence` output) + `http_evidence_add`.
2. `chain_add` every key action: `stage_code=internet` (or `internal`),
   with `tool` holding the literal command (e.g. `feroxbuster -u https://target -w raft-large-directories.txt -x php,zip,bak -d 3 --rate-limit 80`),
   and `result` a hit digest (e.g. `hits: /admin/, /backup/www.zip, /.env`).
3. Right after the run, `asset_test` writes back `status`/`test`/`surface` — without a status the next person will certainly re-scan the same thing.
4. Wordlists and result files always go under `runs/` (the report must be reproducible).
