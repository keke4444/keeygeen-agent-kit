---
name: global-hotpatch
description: >-
  Yakit global hot patch topic. Use when one configuration must make MITM and every Web Fuzzer tab share the same hook set: site-wide transparent encryption/decryption, unified signing/authentication injection, dynamic challenge answering, site-wide colouring and masking, guardrails on dangerous operations. Global hooks run before module hooks and only one can be enabled at a time. Reuses beforeRequest / afterRequest / hijackHTTPRequest / hijackSaveHTTPFlow / mockHTTPRequest.
---

# SKILL: Yakit global hot patch

> AI LOAD INSTRUCTION: this is the "global layer" of the three-layer hot-patch system. The global hot patch is the system-wide hook shared by MITM and Web Fuzzer; the order is `global HotPatch -> module HotPatch`, and only one can be enabled at a time. It is the right place for "protocol normalization" — define site-wide encryption/decryption, signing and colouring once, and MITM plus every Fuzzer tab pick it up automatically. Read the global vs module comparison first, then the hook-named examples under `examples/`.

## 0. Related routes

- Entry point and the three-layer system: [yak](../yak/SKILL.md)
- Module-level MITM hot patch: [mitm-hotpatch](../mitm-hotpatch/SKILL.md)
- Module-level Web Fuzzer hot patch: [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md)

## 1. Global vs module

| Dimension | Global hot patch | Module (MITM / Fuzzer) hot patch |
|---|---|---|
| Entry | Configuration management → global template | MITM configuration / Fuzzer Hot Patch window |
| Scope | every MITM/Fuzzer flow system-wide | only the current MITM task or Fuzzer tab |
| Execution order | runs **before** module hooks | runs after global hooks |
| How many | only 1 at a time | one per MITM/tab, independent |
| Suits | protocol normalization, unified signing, site-wide colouring, guardrails | specialized handling for one task or one endpoint |

```mermaid
flowchart TB
    Flow["one HTTP request/response"] --> G["global HotPatch (beforeRequest/afterRequest/...)"]
    G --> M["module HotPatch (MITM or the current Fuzzer tab)"]
    M --> Done["outbound / output / record"]
```

## 2. Available hooks (same set as MITM; global runs first)

The global hot patch and MITM share **the same `MixPluginCaller` execution pipeline and hook set** (backend `mitm_global_hotpatch_pipeline.go`: at each hook point `globalCaller` runs before `moduleCaller`). So all 12 hooks from [mitm-hotpatch](../mitm-hotpatch/SKILL.md) are **available at the global layer with identical signatures**; the only differences are that global runs before module and applies across MITM + Fuzzer.

The default yakit global template uses `hijackHTTPRequest` + `beforeRequest` + `hijackSaveHTTPFlow` to stamp `X-Yakit-Global-HotPatch` on every flow.

## 3. Index of every hook example (examples/, one function per example)

**Each hook in the table has its own global-style example with a YAK_MAIN self-test**, plus two advanced multi-hook examples reproducing real articles.

| Hook | Global example scenario | File |
|---|---|---|
| `hijackHTTPRequest` | stamp a global marker on every outbound request | [examples/hijack-request.yak](examples/hijack-request.yak) |
| `hijackHTTPResponse` | stamp a global marker on every response | [examples/hijack-response.yak](examples/hijack-response.yak) |
| `hijackHTTPResponseEx` | conditionally rewrite responses using request context | [examples/hijack-response-ex.yak](examples/hijack-response-ex.yak) |
| `beforeRequest` | default Authorization Bearer auto-injection | [examples/before-request.yak](examples/before-request.yak) |
| `afterRequest` | site-wide unified response audit marker | [examples/after-request.yak](examples/after-request.yak) |
| `mirrorHTTPFlow` | site-wide traffic audit counting | [examples/mirror-http-flow.yak](examples/mirror-http-flow.yak) |
| `mirrorFilteredHTTPFlow` | focused audit of filtered traffic | [examples/mirror-filtered-http-flow.yak](examples/mirror-filtered-http-flow.yak) |
| `mirrorNewWebsite` | site-wide asset inventory | [examples/mirror-new-website.yak](examples/mirror-new-website.yak) |
| `mirrorNewWebsitePath` | site-wide path inventory | [examples/mirror-new-website-path.yak](examples/mirror-new-website-path.yak) |
| `mirrorNewWebsitePathParams` | site-wide fuzzable endpoint inventory | [examples/mirror-new-website-path-params.yak](examples/mirror-new-website-path-params.yak) |
| `hijackSaveHTTPFlow` | colour and tag site-wide traffic by status code | [examples/hijack-save-http-flow.yak](examples/hijack-save-http-flow.yak) |
| `mockHTTPRequest` | global kill-switch blocking blacklisted domains | [examples/mock-http-request.yak](examples/mock-http-request.yak) |

Advanced (real article reproductions, several hooks combined):

| Scenario | Hook combination | File |
|---|---|---|
| Site-wide SM4-CBC transparent encryption/decryption, plaintext stored | `beforeRequest` + `afterRequest` + `hijackSaveHTTPFlow` | [examples/advanced-sm4-transparent.yak](examples/advanced-sm4-transparent.yak) |
| Dynamic challenge + HMAC signature injection + response decryption | `beforeRequest` + `afterRequest` + `hijackSaveHTTPFlow` | [examples/advanced-challenge-sign.yak](examples/advanced-challenge-sign.yak) |

### Focus: the dynamic challenge chain from article 009

`examples/advanced-challenge-sign.yak` reproduces the article 009 scenario in full; the self-test makes offline assertions against **the real captured traffic published in the article**:

1. `beforeRequest`: on `/api/user/info`, actively `GET /api/get-challenge`, decrypt it to get the nonce, compute the HMAC signature, and write `X-Auth-Signature`.
2. `afterRequest`: when the request carries `X-Yak-Force-Plaintext: 1`, AES-CBC-decrypt the response to plaintext (so unconditional rewriting does not break the browser's front-end decryption).
3. `hijackSaveHTTPFlow`: MITM leaves live traffic alone and only rewrites the recorded response to plaintext for analysis.

```mermaid
sequenceDiagram
    participant F as Fuzzer/browser
    participant H as global hot patch
    participant C as /api/get-challenge
    participant T as /api/user/info
    F->>H: issue /api/user/info (no signature)
    H->>C: beforeRequest actively GETs the challenge
    C-->>H: encrypted challenge + iv
    H->>H: decrypt to the nonce, compute the HMAC signature
    H->>T: re-issue with X-Auth-Signature
    T-->>H: AES-CBC ciphertext response
    H-->>F: afterRequest decrypts (on demand) / plaintext recorded
```

## 4. Standard shape: hook functions + YAK_MAIN self-test

Exactly as with MITM/Fuzzer — register the hooks, then guard with `if YAK_MAIN { runSelfTest() }`.

- `yak xxx.yak`: `YAK_MAIN = true`, the self-test runs.
- the yakit global hot-patch window: `YAK_MAIN = false`, only the hooks are registered.

> A hook that talks to the network (such as `fetchChallengeSignature` in the challenge chain, which needs `poc.HTTP` for a sub-request) can, during self-test, verify only the **pure functions** it depends on (signature computation, response decryption), so the self-test does not depend on a live target.

> Concurrency and globals (important): the global hot patch has wider reach and higher concurrency. Put only **read-only constants** at top level (keys/IV/rules, assigned once at load and never modified), and **never write shared mutable globals inside a hook**, or concurrent writes across requests crash with a data race. Aggregate across requests with `sync.Map`/`sync.NewMutex()` or `db.*`/`risk.*`. See [webfuzzer-hotpatch section 6](../webfuzzer-hotpatch/SKILL.md) for details.

## 5. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go skills/global-hotpatch/examples/advanced-challenge-sign.yak

# same execution path as Yakit gRPC (global pipeline order: beforeRequest -> hijack -> afterRequest):
go build -o /tmp/yak ./common/yak/cmd/yak.go
printf 'GET / HTTP/1.1\r\nHost: t.example.com\r\n\r\n' > /tmp/req.txt
printf 'HTTP/1.1 500 Internal Server Error\r\nContent-Length: 4\r\n\r\nboom' > /tmp/rsp.txt
/tmp/yak hotpatch-global --script skills/global-hotpatch/examples/hijack-save-http-flow.yak --request /tmp/req.txt --response /tmp/rsp.txt
```

Each example must: finish within 10 seconds, pass every assert, log entirely in English, and print `... self test passed`.

## Reference sources

- yak-project-public 009 (2026-03-18) "front-end encryption that cannot be tested: the global hot patch takes over the signing flow for you"
- yak-project-public 030 (2025-10-24) Yakit hot-patch practical techniques
- yak-project-public 085 (2024-11-27) global configuration plugin environment variables
- Engine implementation: `common/yakgrpc/grpc_global_hotpatch_test.go`
