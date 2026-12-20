---
name: cn-proxy-pool
description: Free Chinese HTTP/SOCKS5 proxy pool: harvest, liveness-check, rotate on demand. Per-command proxy flags only; never touch the machine's network or proxy configuration
whenToUse: When the target carries WAF/IP-ban risk, or high-frequency requests are needed (endpoint brute force, directory scanning, password spraying)
role: vuln-scan
enabled: true
---

# Free Chinese IP proxy pool

Free proxies are unstable; the point is **reducing ban risk**, not hiding identity. For key targets prefer your own egress or a suo5 tunnel.

## ⛔ Iron rule: never touch the machine's network or proxy configuration

A proxy may **only be specified temporarily on a single command**; never modify local configuration under any circumstances. All of the following are forbidden:

| Forbidden | Detail |
|---|---|
| Set a system proxy | GNOME/KDE network settings, `gsettings set org.gnome.system.proxy …`, `networksetup -setwebproxy`, Windows `netsh winhttp set proxy` |
| Write global environment variables | editing `http_proxy` / `https_proxy` / `all_proxy` / `no_proxy` in `/etc/environment`, `/etc/profile`, `/etc/profile.d/*`, `~/.bashrc`, `~/.bash_profile`, `~/.profile`, `~/.zshrc` |
| Change a tool's global config | the proxy entries in `~/.curlrc`, `~/.wgetrc`, `~/.npmrc`, `/etc/apt/apt.conf.d/*proxy*`, `/etc/pip.conf`, `~/.docker/config.json`, `~/.gitconfig` |
| Change proxychains' global config | do not edit `/etc/proxychains4.conf` or `~/.proxychains/proxychains.conf`; if it is genuinely needed, point `-f` at a temporary config under `runs/` and delete it afterwards |
| Touch system networking | iptables/nftables rules, the routing table, DNS (`/etc/resolv.conf`), NetworkManager, starting or stopping VPN/tun devices |
| Persistent export | never `export http_proxy=…` in the shell so it stays in the session; pass it **inline** in front of that one command |

**Correct form** (all command-level and one-shot):

```bash
P=$(shuf -n1 runs/live-proxies.txt)

# Option one: the tool's own proxy flag (first choice)
curl -s --proxy "http://$P" --max-time 15 -I "https://target.example.com/"
nuclei -u https://target.example.com/ -proxy "http://$P" -rate-limit 20
sqlmap -u "https://target.example.com/item?id=1" --proxy="http://$P" --batch --random-agent
ffuf -u https://target.example.com/api/FUZZ -w wordlist.txt -x "http://$P" -rate 20

# Option two: inline environment variables for this command only (no export; gone when the process exits)
http_proxy="http://$P" https_proxy="http://$P" curl -s --max-time 15 "https://target.example.com/"

# Option three: tools that only speak raw TCP → use a suo5 SOCKS5 tunnel (skill suo5-tunnel),
#        do not change the system proxy for them; for proxychains use a temporary config:
proxychains4 -f runs/proxychains.tmp.conf -q nmap -sT -Pn -p 80,443 10.0.0.5
```

## 1. Harvest (merge several sources)
```bash
mkdir -p runs && cd runs
curl -s --max-time 20 "https://www.89ip.cn/tqdl.html?api=1&num=50&port=&address=%E4%B8%AD%E5%9B%BD&isp=" \
  | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{2,5}' >> raw-proxies.txt
curl -s --max-time 20 "http://www.ip3366.net/free/?stype=1" \
  | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}</td>[[:space:]]*<td>[0-9]{2,5}' \
  | sed -E 's#</td>[[:space:]]*<td>#:#' >> raw-proxies.txt
curl -s --max-time 20 "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/countries/CN/data.txt" \
  | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{2,5}' >> raw-proxies.txt
sort -u raw-proxies.txt -o raw-proxies.txt && wc -l raw-proxies.txt
```

## 2. Verify (concurrent liveness check; keep the working ones)
```bash
cat > runs/check_proxy.py <<'PY'
import concurrent.futures, sys, urllib.request
TARGET = "http://www.baidu.com"   # connectivity check only; carries no sensitive data
def ok(proxy):
    try:
        op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": "http://" + proxy, "https": "http://" + proxy}))
        with op.open(TARGET, timeout=6) as r:
            return proxy if r.status == 200 else None
    except Exception:
        return None
with open(sys.argv[1]) as f:
    cands = [l.strip() for l in f if l.strip()]
with concurrent.futures.ThreadPoolExecutor(max_workers=50) as ex:
    for res in ex.map(ok, cands):
        if res: print(res, flush=True)
PY
python3 runs/check_proxy.py runs/raw-proxies.txt > runs/live-proxies.txt
wc -l runs/live-proxies.txt
```

## 3. Rotation and rate limiting
- Pick a random proxy per request; drop it automatically on failure and move to the next.
- Still rate-limit at the target (`-rate-limit` / `--delay`); a proxy only changes the egress IP, it is not an accelerator.
- Record success and failure per egress IP; if the same target blocks you three times in a row, **drop that target** per the rule in the vulnerability-check prompt.

## 4. Cautions
- **Never send credentials, cookies or an uploaded shell through a free proxy** — free proxies may log traffic.
- Liveness checks test connectivity only; never probe with real business requests.
- Before high-frequency brute force, confirm the target has no account lockout policy; stop deliberately before tripping a lockout.
- Delete the temporary configs under `runs/` when done (e.g. `proxychains.tmp.conf`); leave no proxy trace in the system.
- Use only inside the authorized exercise scope.
