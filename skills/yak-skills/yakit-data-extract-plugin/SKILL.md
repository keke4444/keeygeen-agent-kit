---
name: yakit-data-extract-plugin
description: >-
  Solves a high-frequency practical pain point: after a large amount of traffic for one site has accumulated in
  Yakit History, how to pull every unique path for a domain in one go, obtain the login cookie, turn those paths
  into a reusable payload dictionary, and then scan/fuzz path by path carrying the login session. Covers
  db.QueryHTTPFlowsByKeyword for History, URI dedup, cookie extraction, db.SavePayload/YieldPayload dictionary
  management and poc.HTTP sending with a session. Use when the user wants to "extract data from historical traffic
  to drive follow-up scanning".
---

# SKILL: Yakit history data extraction and dictionary-driven scanning

> AI LOAD INSTRUCTION: this skill targets one concrete pain point — "History is piled high with traffic for one
> domain; pull out every unique path, grab the login cookie, then carry on scanning/fuzzing". Two end-to-end
> runnable examples are given: pull traffic by domain, dedup it and extract the cookie; and feed the deduplicated
> paths into a payload dictionary and send real requests with the session. Both pass `yak <file>` self-test; the
> scanning example spins up a real local target site and sends real HTTP requests as evidence.

## 0. Related routes

- Entry point: [yak](../yak/SKILL.md)
- Database APIs (KV / Payload / queries): [yaklang-database](../yaklang-database/SKILL.md)
- To collect during the MITM stage instead of mining the store afterwards: [mitm-hotpatch](../mitm-hotpatch/SKILL.md)
- Training-material cross-reference: `yaklang-ai-training-materials/library-usage/db/db-practice.yak`

## 1. Breaking down the pain point

A common workflow gets stuck on "moving data around":

```mermaid
flowchart LR
    H[lots of History traffic] --> Q[pull by domain]
    Q --> D[URI dedup]
    Q --> C[extract login cookie]
    D --> P[settle into a payload dictionary]
    P --> S[send per-path requests with the cookie]
    C --> S
```

Doing this by hand hurts: duplicate paths, query strings interfering with dedup, cookies scattered across requests, and forgetting the session at scan time.
This skill scriptifies every step with `db` + `poc`.

## 2. Pull History by domain + URI dedup + extract the cookie

The core data shapes (verify first, do not guess):

| Source | Shape |
| --- | --- |
| `db.QueryHTTPFlowsByKeyword(domain)` | returns an iterator (channel) of `*HTTPFlow` |
| `flow.Url` | the full URL string |
| `flow.Request` | a string after `codec.StrconvQuote`; use `codec.StrconvUnquote` to get the raw bytes back |
| login cookie | `poc.GetHTTPPacketHeader(req, "Cookie")` |

```yak
collectFromHistory = func(domain) {
    pairs = []
    for flow in db.QueryHTTPFlowsByKeyword(domain) {
        req = codec.StrconvUnquote(flow.Request)~
        pairs = append(pairs, {"url": flow.Url, "req": []byte(req)})
    }
    return analyzePairs(pairs)   // normalized dedup + cookie collection
}
```

Use "host+path with the scheme and query stripped" as the dedup key, so `?page=1` / `?page=2` are not counted as two entries.

Full example: [examples/collect-domain-urls.yak](examples/collect-domain-urls.yak)

## 3. Feed deduplicated paths into a payload dictionary + scan with the session

Settle the paths into a Yakit payload dictionary (persisted, reusable from Web Fuzzer / the scanner), then send them one by one with the cookie and use the status code to tell live from absent:

```yak
db.SavePayload(group, dedupPaths(paths))~        // store after dedup
for path in db.YieldPayload(group) {             // iterate the dictionary and scan each entry
    raw = sprintf("GET %s HTTP/1.1\r\nHost: %s\r\nCookie: %s\r\nConnection: close\r\n\r\n", path, hostport, cookie)
    rsp, _ = poc.HTTP(raw, poc.timeout(5), poc.save(false))~
    code = poc.GetStatusCodeFromResponse(rsp)    // 200 live / 404 absent
}
```

Full example: [examples/path-scan-with-payload.yak](examples/path-scan-with-payload.yak)
(the self-test starts a real target site on a random local port, really sends HTTP requests, and checks the status code and cookie passthrough)

## 4. Pitfalls (verify before writing)

- `flow.Request` / `flow.Response` are strconv-quoted strings; using them as raw text keeps the escapes — always
  `codec.StrconvUnquote(...)~`.
- `db.YieldPayload(group)` yields the payload content string directly, not an object with a `.Content` field; use `p` as-is.
- `db.SavePayload` writes to the persistent profile store; in a script use a uniquely prefixed group and clean up with
  `defer db.DeletePayloadByGroup(group)` so nothing is polluted.
- Always strip the query before dedup, or different pages of the same endpoint are treated as different URIs.
- When scanning, always use `poc.timeout(...)` + `poc.save(false)` (no store writes during self-test/batch runs) to avoid hangs and History pollution.

## 5. How to verify the extraction/scanning script you wrote

- Just run `yak your-script.yak` and let the `YAK_MAIN` self-test block exercise the logic with synthetic data plus a local target site.
- To verify against real History, first capture a few flows with [mitm-hotpatch](../mitm-hotpatch/SKILL.md) and then run it.
- For the toolchain and command-line verification methods see [yaklang-toolchain](../yaklang-toolchain/SKILL.md).
