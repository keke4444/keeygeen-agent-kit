---
name: kimi-webbridge
description: Drive the user's real Chrome/Chromium through the Moonshot Kimi browser extension (WebBridge): navigate, read pages, click, fill forms, run JS, screenshot
whenToUse: When a browser login session must be reused to reach an admin panel, a JS-rendered page is needed, or a real browser fingerprint is required
role: recon
enabled: true
---

# Kimi WebBridge (browser extension + local daemon)

Installed and running: daemon **v2.0.8** (systemd service `kimi-webbridge`, enabled at boot), listening on `127.0.0.1:10086`, binary `~/.kimi-webbridge/bin/kimi-webbridge`.

## Current state (measured 2026-09)
- Daemon: **managed by systemd** (`/etc/systemd/system/kimi-webbridge.service`, `enabled` + `active`, `Restart=on-failure`).
  Check status: `systemctl status kimi-webbridge`; restart with `sudo systemctl restart kimi-webbridge`.
  **Do not run `kimi-webbridge start`/`upgrade` by hand again** — that spawns a stray process and leaves systemd inactive; to upgrade use
  `sudo systemctl stop kimi-webbridge && ~/.kimi-webbridge/bin/kimi-webbridge upgrade && sudo systemctl start kimi-webbridge`.
- Extension: **Kimi WebBridge v2.0.8, force-installed from the Chrome Web Store by enterprise policy** (extension ID `fldmhceldgbpfpkbgopacenieobmligc`).
  The policy files `/etc/opt/chrome/policies/managed/kimi-webbridge.json` and `/etc/chromium/policies/managed/kimi-webbridge.json`
  both set `ExtensionSettings.force_installed` + `ExtensionInstallForcelist`, so **any Chrome/Chromium profile ships the extension the moment it opens, auto-updates and stays enabled**.
- Chrome 137+ ignores `--load-extension` (the `--disable-features=…` escape hatch is dead too), so **do not go the unpacked-loading route again**.
- If `status` shows `extension_connected: false`: 99% of the time **no browser is running** — start any browser (`kimi-chrome`, or just click the Chrome/Chromium icon) and it connects within 5 seconds.
- For plain page content prefer the `browser-automation` skill (faster, no browser window needed); **when a real login session must be reused this skill is mandatory**

## Prerequisites
1. The daemon is running: `~/.kimi-webbridge/bin/kimi-webbridge status` should show `"running": true` (it starts at boot; normally nothing to do).
2. **A browser must be running** (the extension keeps its connection only while a browser process lives). Launcher `~/.local/bin/kimi-chrome`:
   - by default it starts Chrome's **default profile** (with the real login session — that is the whole value of the bridge);
   - `KIMI_BROWSER=chromium kimi-chrome` switches to Chromium; `KIMI_PROFILE=/path kimi-chrome` selects a separate profile (no login session).
3. Check the connection:
```bash
curl -s http://127.0.0.1:10086/status | python3 -m json.tool
# "extension_connected": true must be present, or later commands will fail
```

## How to call it
```bash
WB=http://127.0.0.1:10086/command
call() { printf '%s' "$2" > /tmp/wb.json; curl -s -X POST $WB -H 'Content-Type: application/json' --data-binary @/tmp/wb.json; }
```
> For JSON containing non-ASCII text, always go through a temp file + `--data-binary`; never inline it with echo/heredoc.

### Common actions
```bash
# open a page (new tab)
call navigate '{"action":"navigate","args":{"url":"https://target.example.com/login","newTab":true,"group_title":"recon"},"session":"recon1"}'

# read the page as plain text (most used)
call evaluate '{"action":"evaluate","args":{"code":"(() => document.body.innerText.slice(0,6000))()"},"session":"recon1"}'

# get the accessibility tree (with @e element refs for later click/fill)
call snapshot '{"action":"snapshot","args":{},"session":"recon1"}'

# run arbitrary JS: harvest the front-end endpoint inventory (the recon/endpoint-discovery workhorse)
call evaluate '{"action":"evaluate","args":{"code":"(() => {const s=new Set();for(const e of performance.getEntriesByType(\"resource\"))s.add(e.name);const m=document.documentElement.innerHTML.match(/[\\\"\\x27]\\/(api|v[0-9])\\/[a-zA-Z0-9_\\-\\/{}]+/g)||[];m.forEach(x=>s.add(x));return [...s].slice(0,200).join(\"\\n\")})()"},"session":"recon1"}'

# click / fill
call click '{"action":"click","args":{"ref":"@e12"},"session":"recon1"}'
call fill  '{"action":"fill","args":{"ref":"@e15","value":"admin"},"session":"recon1"}'

# screenshot (returns a file path, not base64)
call screenshot '{"action":"screenshot","args":{"path":"$DSH_HOME/redteam/engagements/<target>/runs/shot.png"},"session":"recon1"}'

# capture network requests (to find endpoints)
call network '{"action":"network","args":{},"session":"recon1"}'

# list / close tabs
call list_tabs '{"action":"list_tabs","args":{},"session":"recon1"}'
call close_session '{"action":"close_session","args":{},"session":"recon1"}'
```
Raw CDP passthrough (advanced): `{"action":"cdp","args":{"method":"Network.getAllCookies"}}`.

## How it fits the red-team flow
- **Endpoint discovery**: open the site → `evaluate` to harvest resource timing plus endpoint paths inside in-page JS → hand the inventory to the vulnerability-check role for broken-access-control and unauthenticated-access testing.
- **Logged-in pages**: an admin panel the user is already logged into can be read straight through `navigate` + `evaluate`, with no re-login.
- **JS-rendered sites**: more faithful than curl; you get the DOM after the SPA renders.
- Write discovered URLs/titles back through `asset_add` as usual (`tool="kimi-webbridge"`).

## Limitations (know these)
- **No headless mode**: a graphical session must exist (`DISPLAY=:10.0` works on this machine).
- Chrome/Edge only; cross-origin iframes unsupported; `click`/`fill` are synthetic events, so CAPTCHAs and banking controls do not work.
- Extension and daemon versions are tightly coupled: if `status` shows a non-empty `update_available`, upgrade the daemon through the systemd stop → `upgrade` → start sequence above; the extension auto-updates to the newest version by policy.
- Linux is outside the official support matrix (it works, but is not guaranteed).

## Fallback when the extension is unavailable
See the `browser-automation` skill (headless chromium, zero dependencies).
