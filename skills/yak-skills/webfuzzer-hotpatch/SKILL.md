---
name: webfuzzer-hotpatch
description: >-
  Yakit Web Fuzzer hot patch deep dive. Use when the user needs to automatically encrypt/decrypt requests and responses with code while sending packets from a single Web Fuzzer tab, inject signatures, retry intelligently, define custom business-failure checks, generate payloads dynamically with a fuzztag, or extract parameters from responses for correlated testing. Covers beforeRequest / afterRequest / retryHandler / customFailureChecker / mirrorHTTPFlow / mockHTTPRequest and the {{yak(...)}} fuzztag.
---

# SKILL: Yakit Web Fuzzer Hot Patch

> AI LOAD INSTRUCTION: This is the "module-level Web Fuzzer" topic in the three-layer hot patch system. Web Fuzzer hot patching acts on the packet flow of a single Fuzzer tab; the most typical uses are "internal network crypto countermeasures" (request encryption, response decryption, signature injection) and "automated decisions" (retry, business failure checks). Read the Hook signatures and return-value semantics first, then the examples under `examples/` named after each Hook; every one of them can self-test via `yak <file>`. For "all kinds of frontend crypto HACKs / showing the user plaintext", go straight to the combo recipes in section 5 (`examples/combo-*.yak`); before writing any hot patch, always read section 6 "Concurrency and global variables" to avoid race crashes.

## 0. Related routes

- Main entry point and the three-layer system: [yak](../yak/SKILL.md)
- MITM hot patch (proxy-side hijacking/mirroring/recording): [mitm-hotpatch](../mitm-hotpatch/SKILL.md)
- Global hot patch (runs before modules, shared by MITM/Fuzzer): [global-hotpatch](../global-hotpatch/SKILL.md)

## 1. Hook signatures and return-value semantics

Web Fuzzer hot patch hooks differ from MITM in one key way: hijacking hooks submit their modifications through the **return value** (not forward/drop).

| Hook | Signature | Purpose | How it submits |
|---|---|---|---|
| `beforeRequest` | `(https, originReq, req) -> req` | Rewrite before the request goes out (encrypt/sign/add headers) | `return` the new request |
| `afterRequest` | `(https, originReq, req, originRsp, rsp) -> rsp` | Rewrite before the response is displayed (decrypt/format) | `return` the new response |
| `retryHandler` | `(https, retryCount, req, rsp, retry)` | Decide the next step when a retry fires | `retry([newReq])` |
| `customFailureChecker` | `(https, req, rsp, fail)` | Custom "failure" verdict | `fail("reason")` |
| `mirrorHTTPFlow` | `(req, rsp, params) -> params` | Extract parameters for `{{params(name)}}` | `return` a map |
| `mockHTTPRequest` | `(https, url, req, mockResponse)` | Use a local response when offline/no service | `mockResponse(rspStr)` |

> Note: the Web Fuzzer `mirrorHTTPFlow(req, rsp, params)` and the MITM `mirrorHTTPFlow(isHttps, url, req, rsp, body)` have **different signatures**; do not mix them up.

## 2. Core scenario one: internal network crypto countermeasures

Modern web applications often encrypt or sign requests and responses. Sink the encrypt/decrypt/sign logic into a hot patch and you can fuzz the **plaintext** directly in the Fuzzer, with encryption applied on send and decryption applied on display.

```mermaid
flowchart LR
    Plain["Plaintext request written in the Fuzzer"] -->|beforeRequest encrypt/sign| Wire["Actual outbound ciphertext/signed request"]
    Wire --> Server["Target server"]
    Server -->|Ciphertext response| After["afterRequest decrypt"]
    After --> View["Plaintext response visible in the Fuzzer"]
```

| Scenario | Hook | Example |
|---|---|---|
| timestamp+nonce+HMAC signature injection | `beforeRequest` | [examples/before-request.yak](examples/before-request.yak) |
| AES-CBC response decryption (plaintext in the Fuzzer) | `afterRequest` | [examples/after-request.yak](examples/after-request.yak) |

The same applies to the Chinese national algorithms (SM4-CBC / SM2 / SM3); just swap `codec.AESCBC*` for `codec.SM4*` / `codec.Sm3`.

## 3. Core scenario two: automated decisions (retry / failure checks)

The two functions introduced in article 043 turn "analyze the response by hand, then decide what to do" into automation and code:

| Scenario | Hook | Example |
|---|---|---|
| 405→POST / 429 back off / 401 give up / 5xx retry | `retryHandler` | [examples/retry-handler.yak](examples/retry-handler.yak) |
| 200 OK but the body contains failure keywords, so treat it as failure | `customFailureChecker` | [examples/custom-failure-checker.yak](examples/custom-failure-checker.yak) |
| Use a local response for integration testing while the target is not up | `mockHTTPRequest` | [examples/mock-http-request.yak](examples/mock-http-request.yak) |

- `retryHandler` must be used together with the Yakit Fuzzer retry settings (retry enabled + failure status codes specified).
- `customFailureChecker` solves the brute-force filtering problem of "200 at the protocol layer, failure at the business layer".
- `mockHTTPRequest` lets payload rendering/retry/failure checks run end to end for integration testing without a real service.

## 4. Core scenario three: fuzztags and correlated testing

| Scenario | Mechanism | Example |
|---|---|---|
| Dynamic hash payloads | `{{yak(hash|md5,admin)}}` | [examples/fuzztag-handle.yak](examples/fuzztag-handle.yak) |
| Multi-step request to extract token/csrf | `mirrorHTTPFlow` returns a map → `{{params(name)}}` | [examples/mirror-http-flow.yak](examples/mirror-http-flow.yak) |

Any ordinary function defined in the hot patch, `f = func(param){ return [...] }`, can be called as a `{{yak(f|args)}}` tag, and each element of the returned array is one payload.

## 5. Frontend crypto countermeasure combos (showing the user plaintext)

A single hook solves a single-point problem; a real "frontend crypto HACK" usually needs **several hooks combined**: encrypt/sign on the request side, decrypt on the response side, so that you always face **plaintext** in the Fuzzer. This is exactly the core play for bypassing frontend encryption to run brute force and tests.

```mermaid
flowchart LR
    P["Plaintext payload you wrote"] -->|beforeRequest / fuzztag encrypt+sign| W["Outbound ciphertext (passes signature verification)"]
    W --> S["Target server"]
    S -->|Ciphertext response| D["afterRequest / mirrorHTTPFlow decrypt"]
    D --> V["Plaintext in the Fuzzer, success visible at a glance"]
```

| Combo recipe | Hooks involved | Frontend protection countered | Example |
|---|---|---|---|
| AES-CBC write-plaintext/read-plaintext roundtrip | `beforeRequest` + `afterRequest` | CryptoJS AES-CBC with a static key | [examples/combo-aescbc-plaintext-roundtrip.yak](examples/combo-aescbc-plaintext-roundtrip.yak) |
| Encryption + HMAC signature verification, double protection | `beforeRequest` + `afterRequest` | AES encryption plus a signature to prevent tampering | [examples/combo-sign-and-encrypt.yak](examples/combo-sign-and-encrypt.yak) |
| RSA-OAEP + AES-GCM hybrid encryption | `{{yak(...)}}` fuzztag + `mirrorHTTPFlow` | Dynamic public key + asymmetric wrapping of a symmetric key | [examples/combo-rsa-aesgcm-hybrid.yak](examples/combo-rsa-aesgcm-hybrid.yak) |

Key points:
- On the **request side**, use `beforeRequest` (encrypt/sign the whole packet) or the `{{yak(fn|...)}}` fuzztag (encrypt only one field).
- On the **response side**, use `afterRequest` (turn the response directly into plaintext output) or `mirrorHTTPFlow` (extract the decryption result into variables, reference them with the sequence `{{params(name)}}`, and see success at a glance in the results table).
- For dynamic keys/public keys, use **Web Fuzzer sequences**: Step0 fetches the key → the data extractor stores `publicKey`/`privateKey` → Step1 references `{{params(publicKey)}}` (see the header comment of the hybrid encryption example).
- Common algorithm APIs: `codec.AESCBCEncryptWithPKCS7Padding` / `codec.AESGCMEncryptWithNonceSize12` / `codec.RSAEncryptWithOAEP` / `codec.HmacSha256`; for the Chinese national algorithms switch to `codec.Sm4*` / `codec.SM2*`.

> Why "plaintext password transport" is worth testing: see article 183 — frontend encryption only raises the bar; the password can still be recovered from the traffic in essence. Once the chain is decrypted to plaintext, regular injection, brute force and logic testing all become usable again.

## 6. Concurrency and global variables: prefer "read-only constants", otherwise you crash

**This is the crash pitfall you hit most easily with hot patching.** MITM / Web Fuzzer invoke the same hook (the same script instance) **concurrently** for multiple requests. If your hook **reads and writes the same top-level mutable global variable** (for example `append` to a global slice, assign to a global map, increment a global counter), multiple goroutines writing at once trigger a **data race** — at best garbled results, at worst a direct panic crash.

Rules:

- **Put configuration/keys/IVs/rule tables at the top level, but treat them as "read-only constants"**: assign once at load time, and **never modify** them inside a hook. That usage is concurrency-safe by nature (all the encryption combo examples in this section are written that way).
- **Do not write to shared mutable globals inside a hook.** When you need to accumulate or collect:
  - Prefer keeping state in **function locals** or passing it out through the return value (`mirrorHTTPFlow` returns a map, `afterRequest` returns a packet).
  - If you really must aggregate across requests, use concurrency-safe containers/locks: `sync.Map`, `sync.NewMutex()` locking, or Yakit's `db.*` / `risk.*` to record it, rather than a bare `append` to a global slice.

```yak
// Counter-example (crashes under concurrency): multiple requests append to the same global slice
RESULTS = []
mirrorHTTPFlow = func(req, rsp, params) { RESULTS = append(RESULTS, req); return {} }  // Dangerous!

// Correct example: keep only read-only constants at the top level, carry results out through the return value
AES_KEY = codec.DecodeHex("3132...")~   // read-only constant, never modified again
afterRequest = func(https, oreq, req, orsp, rsp) {
    return poc.ReplaceHTTPPacketBody(rsp, decrypt(AES_KEY, poc.GetHTTPPacketBody(rsp)))
}
```

> The single-hook `mirror-*` examples in this library use global slice/map accumulation so that "self-tests can assert" — that is a demo style for **single-threaded command-line self-tests**; when you drop them into a real concurrent MITM/Fuzzer, change them to read-only constants plus return values/locks per the rules above.

## 7. Standard layout: hook functions + YAK_MAIN self-test

```yak
beforeRequest = func(https, originReq, req) {
    // rewrite req
    return req
}

func runSelfTest() {
    // construct a mock request, call the hook, assert on the return value
}

if YAK_MAIN {
    runSelfTest()
}
```

`YAK_MAIN` distinguishes the runtime environment:

- `yak xxx.yak` on the command line: `YAK_MAIN = true`, run the self-test.
- Yakit Fuzzer hot patch window: `YAK_MAIN = false`, only register the hooks.

### How to mock a self-test for each Hook

| Hook | Self-test verification method |
|---|---|
| `beforeRequest` / `afterRequest` | Construct mock request/response, assert on the returned packet contents (you can reverse-decrypt the encryption result to verify the roundtrip) |
| `retryHandler` | Define your own `retry` callback (`func(args...)`) and assert on call count and the new request contents |
| `customFailureChecker` | Define your own `fail` callback and assert whether it got marked as failed |
| `mirrorHTTPFlow` | Call it directly and assert on the extracted fields in the returned map |
| `mockHTTPRequest` | Define your own `mockResponse` callback and verify the target is triggered |

## 8. Common codec / poc API quick reference

| Purpose | API |
|---|---|
| AES-CBC encrypt/decrypt | `codec.AESCBCEncrypt(key, data, iv)~` / `codec.AESCBCDecrypt(key, cipher, iv)~` |
| Base64 encode/decode | `codec.EncodeBase64(b)` / `codec.DecodeBase64(s)~` |
| HMAC-SHA256 (returns bytes) | `codec.EncodeToHex(codec.HmacSha256(key, data))` |
| Hashing | `codec.Md5(s)` / `codec.Sha256(s)` / `codec.EncodeToHex(codec.Sm3(s))` |
| Status code | `poc.GetStatusCodeFromResponse(rsp)` |
| Change the method | `poc.ReplaceHTTPPacketMethod(req, "POST")` |
| Change body / header | `poc.ReplaceHTTPPacketBody` / `poc.ReplaceHTTPPacketHeader` |
| Get request method/path | `poc.GetHTTPRequestMethod(req)` / `poc.GetHTTPRequestPath(req)` |

## 9. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go skills/webfuzzer-hotpatch/examples/before-request.yak

# Same execution path as Yakit gRPC (MutateHookCaller); verify the {{yak(...)}} fuzztag:
go build -o /tmp/yak ./common/yak/cmd/yak.go
printf 'GET / HTTP/1.1\r\nHost: t.example.com\r\n\r\n' > /tmp/req.txt
/tmp/yak hotpatch-webfuzzer --script skills/webfuzzer-hotpatch/examples/fuzztag-handle.yak \
    --request /tmp/req.txt --fuzztag '{{yak(hash|md5,hello)}}'
```

Each example should: finish within 10 seconds, pass all asserts, log in English only, and print `... self test passed`.

## References

- yak-project-public 043 (2025-07-25) New Web Fuzzer hot patch functions — retry control and error handling
- yak-project-public 183 (2023-09-14) Advanced penetration testing techniques: analyzing signature verification and frontend encryption (part 1) (HMAC signature verification + AES-CBC, source of the combo recipe)
- yak-project-public 177 (2023-10-11) Advanced penetration testing techniques (part 2): countering frontend dynamic keys and asymmetric encryption protection (RSA-OAEP + AES-GCM hybrid, source of the hybrid encryption combo)
- yak-project-public 084 (2024-12-05) Advanced penetration testing techniques (part 3): vulnerability testing behind frontend encryption
- yak-project-public 270 (2022-07-28) Frontend AES-ECB encryption web security testing in practice
- yak-project-public 282/285 (2022-05) Yakit Web Fuzzer ultimate capability upgrade: hot patch fuzzing
- yak-project-public 167 (2023-11-17) Web Fuzzer advanced
- Engine implementation: `common/yak/script_engine_for_fuzz.go`
