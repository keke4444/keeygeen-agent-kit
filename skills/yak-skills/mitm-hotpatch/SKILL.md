---
name: mitm-hotpatch
description: >-
  Yakit MITM hot patch topic. Use when code inside the MITM proxy must dynamically hijack or modify requests and responses, mirror traffic for analysis, tag and colour flows before they are recorded, or mock guardrails around dangerous operations. Covers every hook — hijackHTTPRequest / hijackHTTPResponseEx / the mirror series / hijackSaveHTTPFlow / mockHTTPRequest — and the forward/drop semantics.
---

# SKILL: Yakit MITM hot patch

> AI LOAD INSTRUCTION: this is the "module-level MITM" topic of Yaklang's three-layer hot-patch system. The MITM hot patch lets a security tester take over the processing stages of HTTP traffic dynamically with Yaklang code, without interrupting the proxy service. Read the hook timing table and the forward/drop semantics on this page first, then the hook-named examples under `examples/`; each example can be self-tested directly with `yak <file>`.

## 0. Related routes

- Entry point and the three-layer system: [yak](../yak/SKILL.md)
- Web Fuzzer hot patch (single-tab send encryption/retry): [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md)
- Global hot patch (system-wide hooks that run before module hooks): [global-hotpatch](../global-hotpatch/SKILL.md)

## 1. The three basic roles

Understand the three parties of MITM before the hooks:

```mermaid
flowchart LR
    Browser["MITM client (browser/App/script)"] --> Proxy["MITM proxy (Yakit)"]
    Proxy --> Server["target server"]
    Server --> Proxy
    Proxy --> Browser
```

- Browser: the end that points traffic at Yakit (a browser, a mobile App, an automation script).
- MITM proxy (Yakit): receives requests, may modify or drop them, then forwards to the target; responses can be modified again before being written back to the client. Every hook hangs inside the proxy.
- Target server: the real backend.

## 2. The three hook families and when they fire

Yakit MITM splits hooks into three families: request/response hijacking (synchronous and serial, may modify or drop), mirroring (observation and analysis only), and packet-store processing.

| Hook | When it fires | Can rewrite | How it commits |
|---|---|---|---|
| `hijackHTTPRequest(isHttps, url, req, forward, drop)` | after the browser issues a request, before it goes to the target (the main request interception point) | yes | `forward(req)` / `drop()` |
| `hijackHTTPResponse(isHttps, url, rsp, forward, drop)` | after the target's response arrives, before it is written back to the client | yes | `forward(rsp)` / `drop()` |
| `hijackHTTPResponseEx(isHttps, url, req, rsp, forward, drop)` | same, but with `req` available too (recommended) | yes | `forward(rsp)` / `drop()` |
| `beforeRequest(isHttps, oreq, req)` | the last moment before a request egresses (after hijackHTTPRequest) | yes (via the return value) | `return req` |
| `afterRequest(isHttps, oreq, req, orsp, rsp)` | the last moment before a response is written back (after the hijack response) | yes (via the return value) | `return rsp` |
| `mirrorHTTPFlow(isHttps, url, req, rsp, body)` | after each request/response pair completes (all traffic) | no, observe only | none |
| `mirrorFilteredHTTPFlow(isHttps, url, req, rsp, body)` | only traffic passing the filter rules | no, observe only | none |
| `mirrorNewWebsite(isHttps, url, req, rsp, body)` | a new domain is discovered (once per domain) | no, observe only | none |
| `mirrorNewWebsitePath(isHttps, url, req, rsp, body)` | a new path is discovered (once per domain+path) | no, observe only | none |
| `mirrorNewWebsitePathParams(isHttps, url, req, rsp, body)` | a new parameter combination is discovered (deduplicated by structure) | no, observe only | none |
| `hijackSaveHTTPFlow(flow, modify, drop)` | the last step before a flow is recorded into History | yes (modify the flow) | `modify(flow)` / `drop()` |
| `mockHTTPRequest(isHttps, url, req, mockResponse)` | before a request egresses; a local response can replace it | yes (replace the response) | `mockResponse(rspStr)` |

### forward / drop semantics (the heart of the hijack family)

- `forward(req|rsp)`: release the (possibly rewritten) packet. A hijack hook **must** call forward or drop for every packet, or that request hangs.
- `drop()`: discard the packet.
- When the target does not match, still `forward(the original packet)` so the rest of the traffic and later plugins keep processing.

### The special case of beforeRequest / afterRequest

The word "Request" here follows Burp/Zap usage and means the whole round trip "browser issues a request → proxy forwards → proxy receives the response".

- `beforeRequest`: the last chance to modify a request before it egresses, committed through the **return value**; the modification is not visible in the user's hijack UI.
- `afterRequest`: the last chance to modify a response before it is written back, also committed through the return value.

## 3. mirror deduplication semantics (important)

For this sequence of visits:

```text
http://a:8080/abc/        http://a:8080/abc/12      http://a:8080/abc/13
http://a:8080/abc/14      http://a:8080/abc/14?x=1  http://b:8080/abc/14
```

- `mirrorNewWebsite`: fires twice (once for domain `a:8080`, once for `b:8080`).
- `mirrorNewWebsitePath`: fires five times (four distinct paths under `a:8080` plus `b:8080/abc/14`; `/abc/14?x=1` with a query is still `/abc/14` and does not repeat).
- `mirrorNewWebsitePathParams`: deduplicates by query-parameter **structure** (the same parameter name with a different value does not fire again).

## 4. Index of every hook example (examples/, one function per example)

**Every hook in the table has its own example with a YAK_MAIN self-test**; `yak <file>` proves it, and the evidence is in `scripts/validate-skills.yak`.

| Hook | Example scenario | File |
|---|---|---|
| `hijackHTTPRequest` | modify a JSON business field (amount) before egress | [examples/hijack-request.yak](examples/hijack-request.yak) |
| `hijackHTTPResponse` | add security headers and strip version strings, from the response alone | [examples/hijack-response.yak](examples/hijack-response.yak) |
| `hijackHTTPResponseEx` | remove blocking JS (alert/redirect) while keeping the debug page | [examples/hijack-response-ex.yak](examples/hijack-response-ex.yak) |
| `beforeRequest` | inject a Trace header at the last moment before egress (via the return value) | [examples/before-request.yak](examples/before-request.yak) |
| `afterRequest` | stamp a debug marker before write-back (via the return value) | [examples/after-request.yak](examples/after-request.yak) |
| `mirrorHTTPFlow` | passive scanning of all traffic for sensitive information leaks | [examples/mirror-http-flow.yak](examples/mirror-http-flow.yak) |
| `mirrorFilteredHTTPFlow` | count filtered traffic by content type | [examples/mirror-filtered-http-flow.yak](examples/mirror-filtered-http-flow.yak) |
| `mirrorNewWebsite` | new domain discovery → asset inventory | [examples/mirror-new-website.yak](examples/mirror-new-website.yak) |
| `mirrorNewWebsitePath` | new path discovery and deduplicated collection | [examples/mirror-new-website-path.yak](examples/mirror-new-website-path.yak) |
| `mirrorNewWebsitePathParams` | new parameter-combination discovery → target selection for fuzzing | [examples/mirror-new-website-path-params.yak](examples/mirror-new-website-path-params.yak) |
| `hijackSaveHTTPFlow` | tag and colour sensitive words before recording | [examples/hijack-save-http-flow.yak](examples/hijack-save-http-flow.yak) |
| `mockHTTPRequest` | mock guardrail around dangerous operations (DELETE/PUT) | [examples/mock-http-request.yak](examples/mock-http-request.yak) |

## 5. Standard shape: hook functions + YAK_MAIN self-test

Every MITM hot-patch script has the same structure — register the hooks as function variables, then guard local self-testing with `if YAK_MAIN { runSelfTest() }`:

```yak
hijackHTTPRequest = func(isHttps, url, req, forward, drop) {
    // ... rewrite when the target matches; forward the original packet when it does not
    forward(req)
}

func runSelfTest() {
    // capture the result with custom forward/drop callbacks and assert on it
}

if YAK_MAIN {
    runSelfTest()
}
```

`YAK_MAIN` is a global boolean injected by the engine:

- `yak xxx.yak` from the command line: `YAK_MAIN = true`, `runSelfTest()` runs the mock self-test.
- loaded in the yakit MITM hot-patch window: `YAK_MAIN = false`, the self-test block does not run, only hooks are registered.

So pasting a complete script including its self-test block back into yakit is entirely safe.

> Concurrency and globals (important, avoids crashes): MITM calls the same hook **concurrently**. Treat top-level globals as **read-only constants** (keys/IV/rule tables assigned once at load, never modified inside a hook). **Never write shared mutable globals inside a hook** (a bare `append` to a global slice or an assignment to a global map panics outright with a data race). When aggregation across requests is needed, use `sync.Map`/`sync.NewMutex()` or record through `db.*`/`risk.*`; the global accumulators in this library's `mirror-*` examples are only demonstration code for **single-threaded command-line self-testing**. See [webfuzzer-hotpatch section 6](../webfuzzer-hotpatch/SKILL.md) for details.

### How each hook mocks its self-test

| Hook | Self-test verification method |
|---|---|
| `hijackHTTPRequest` / `hijackHTTPResponseEx` | custom `forward`/`drop` callbacks, then assert on the captured packet contents |
| `mirror*` | call the hook directly and assert the outer state changed (set/slice/colour fields) |
| `hijackSaveHTTPFlow` | emulate `*HTTPFlow` with a `map`, stub `AddTag`/colour methods, verify `modify(flow)` is called |
| `mockHTTPRequest` | custom `mockResponse` callback, verify it fires on the target and not off it |

## 6. Common API cheat sheet

| Purpose | API |
|---|---|
| Get the request/response body | `poc.GetHTTPPacketBody(packet)` |
| Replace the body | `poc.ReplaceHTTPPacketBody(packet, newBody)` |
| Get/replace a header | `poc.GetHTTPPacketHeader(packet, key)` / `poc.ReplaceHTTPPacketHeader(packet, key, val)` |
| Get the request method | `poc.GetHTTPRequestMethod(req)` |
| Get the response status code | `poc.GetStatusCodeFromResponse(rsp)` |
| Raw flow text | `codec.StrconvUnquote(flow.Request)~` / `codec.StrconvQuote(str)` |
| Actively send a request | `poc.HTTP(raw, poc.https(b), poc.timeout(5), poc.save(false))~` |

## 7. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go skills/mitm-hotpatch/examples/hijack-request.yak
# or with the installed engine: yak skills/mitm-hotpatch/examples/hijack-request.yak

# verify against a real request along the same execution path as Yakit gRPC:
go build -o /tmp/yak ./common/yak/cmd/yak.go
printf 'POST /api/order/create HTTP/1.1\r\nHost: shop.example.com\r\nContent-Type: application/json\r\n\r\n{"amount":100}' > /tmp/req.txt
/tmp/yak hotpatch-mitm --script skills/mitm-hotpatch/examples/hijack-request.yak --request /tmp/req.txt
```

Each example must: finish within 10 seconds, pass every assert, log entirely in English, and end with `... self test passed`.

## Reference sources

- yak-project-public 031 (2025-10-17) full walkthrough of the MITM hot patch: the four practical scenarios of hook functions in one article
- yak-project-public 030 (2025-10-24) Yakit hot-patch practical techniques
- yak-project-public 024 (2025-12-05) Mock reshapes pollution-free client testing
- Engine implementation: `common/yak/hook_mixed_plugin_caller.go`
