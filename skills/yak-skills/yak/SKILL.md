---
name: yak
description: >-
  Entry point and router for yak-skills. When the user wants Yaklang programming, Yak hot patching (MITM / Web Fuzzer / global), Yakit secondary development or MCP testing, start here to decide which topic skill to enter. This page sets out the three-layer hot-patch system, the YAK_MAIN debugging convention and the go run test method, and routes requests to yakit-basic / yakit-ui-binding / mitm-hotpatch / webfuzzer-hotpatch / global-hotpatch / yaklang-syntax / yaklang-database / yakit-native-plugin / yakit-rightclick-plugin / yaklang-toolchain / yakit-data-extract-plugin.
---

# SKILL: yak-skills entry point

> AI LOAD INSTRUCTION: this is the top-level router for the yak-skills knowledge base. Yaklang is a DSL built for security research and penetration testing (file extension `.yak`), and its most central, most error-prone mechanism is "hot patching (Hot Patch)". For any Yaklang / Yak hot patch / Yakit task, read this page first to pick the topic, then drill into the matching skill as needed. Every example can be tested for real with `go run common/yak/cmd/yak.go <file>` or `yak <file>`.

## 1. Routing table: which task goes to which skill

| Task signal | Enter skill |
|---|---|
| What Yakit is, how to install it, what each UI area does, how the engine connects, how a beginner gets started | [yakit-basic](../yakit-basic/SKILL.md) |
| How a yak script makes Yakit show tables/charts/progress bars/cards/site trees: the yakit.* library functions and the UI interaction mechanism | [yakit-ui-binding](../yakit-ui-binding/SKILL.md) |
| Hijacking or modifying requests/responses in the MITM proxy, mirroring traffic for analysis, recording with tags and colours, mocking dangerous operations | [mitm-hotpatch](../mitm-hotpatch/SKILL.md) |
| Web Fuzzer single-tab encryption/decryption, signature injection, smart retry, business-failure verdicts, fuzztag, correlating extracted parameters | [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) |
| One configuration shared by MITM and every Fuzzer: site-wide transparent encryption, unified signing, dynamic challenges, site-wide colouring guardrails | [global-hotpatch](../global-hotpatch/SKILL.md) |
| Writing or reading Yaklang syntax: variables, control flow, functions, closures, f-string, error handling with `~` | [yaklang-syntax](../yaklang-syntax/SKILL.md) |
| Data persistence and queries: SQLite, key-value storage, payload dictionaries, project configuration | [yaklang-database](../yaklang-database/SKILL.md) |
| Writing Yakit native plugins (yak/mitm types), cli argument forms, mitm passive scanning, mitm+cli interactive loading of external arguments | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |
| Writing Yakit right-click codec plugins (only a handle function), History right-click lookup by flow id to extract (progress bar), codec+cli selecting what to extract, Web Fuzzer right-click encode/decode and selection transforms | [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md) |
| How to verify a plugin you wrote: go run engine, hotpatch-* / codec-plugin verification commands, debugging MITM with the repository | [yaklang-toolchain](../yaklang-toolchain/SKILL.md) |
| Extracting domains/URIs/cookies from History for path scanning and fuzzing | [yakit-data-extract-plugin](../yakit-data-extract-plugin/SKILL.md) |

## 2. The three-layer hot-patch system (core mental model)

Hot patching lets Yaklang code take over stages of HTTP traffic processing dynamically, **without interrupting the service**. It has three layers, executed top to bottom:

```mermaid
flowchart TB
    Global["Global hot patch\nshared by MITM and every Fuzzer, only 1 enabled at a time"] --> Module
    subgraph Module [module hot patch]
        MITM["MITM hot patch\nproxy side: hijack/mirror/record/mock"]
        Fuzzer["Web Fuzzer hot patch\nsingle tab: encrypt/decrypt/sign/retry/fuzztag"]
    end
    Module --> Done["outbound / output / record"]
```

| Layer | Scope | Typical hooks | skill |
|---|---|---|---|
| Global | all MITM/Fuzzer traffic system-wide; runs first | `beforeRequest` `afterRequest` `hijackSaveHTTPFlow` | global-hotpatch |
| Module - MITM | the current MITM task | `hijackHTTPRequest` `hijackHTTPResponseEx` `mirror*` `hijackSaveHTTPFlow` `mockHTTPRequest` | mitm-hotpatch |
| Module - Fuzzer | the current Fuzzer tab | `beforeRequest` `afterRequest` `retryHandler` `customFailureChecker` `mirrorHTTPFlow` | webfuzzer-hotpatch |

> Key difference: MITM hijack hooks commit with `forward(pkt)/drop()`; the Fuzzer's `beforeRequest/afterRequest` commit with their **return value**. The Fuzzer's `mirrorHTTPFlow(req, rsp, params)` and MITM's `mirrorHTTPFlow(isHttps, url, req, rsp, body)` have different signatures.

## 3. Uniform shape: hook functions + YAK_MAIN self-test

Every hot-patch script follows the same structure — register the hooks as function variables, then guard local self-testing with `if YAK_MAIN { runSelfTest() }`:

```yak
// 1) register the hooks (the only thing yakit does when loading)
hijackHTTPRequest = func(isHttps, url, req, forward, drop) {
    forward(req)
}

// 2) local self-test (only runs from the command line)
func runSelfTest() {
    // verify hook behaviour with mock data + custom callbacks + asserts
}

if YAK_MAIN {
    runSelfTest()
}
```

> Important: yak **does not call `func main()` automatically**. During script execution only top-level statements run, top to bottom; `func main(){}` is just an ordinary function and must be called explicitly. So the entry convention is a top-level `if YAK_MAIN { main() }` (or `if YAK_MAIN { runSelfTest() }`), never a bare `main()`. A bare `main()` would also run the self-test when the script is loaded as a module/plugin.

`YAK_MAIN` is a global boolean injected by the yaklang engine:

- `yak xxx.yak` / `go run common/yak/cmd/yak.go xxx.yak` from the command line: the engine takes the `ExecuteMain` path, injects `YAK_MAIN = true` → `runSelfTest()` runs.
- loaded in a yakit MITM / Fuzzer / global hot-patch window: `YAK_MAIN = false` → only the hooks are registered, the self-test block does not run.

Therefore: **pasting a complete script including its self-test block back into yakit is entirely safe** — yakit will not run your mock data. That is the safe debugging loop: one-key self-test on the command line, then paste back into yakit.

## 4. Testing conventions

```bash
# recommended: run with the yaklang source engine (you get the newest capabilities)
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go <path-to>.yak

# or use the installed engine
yak <path-to>.yak
```

Pass criteria: the script finishes within 10 seconds, every `assert` passes, `log` output is entirely in English, and `... self test passed` appears at the end.

## 5. Engineering principles (follow these when contributing to this library)

- Comments in English, and `log` output, string contents and payloads all in English too.
- Prefer `~` (tilde) for error handling; verify key results with `assert`.
- Put a `// keyword: ...` comment at key code sites so grep and AI retrieval can find them.
- No emoji; ASCII, Chinese and necessary punctuation only.
- Take pride in checking the docs, be ashamed of guessing at an API; when unsure use `desc(obj)` or just `go run` it.
- Concurrency safety: hot-patch hooks are called **concurrently**. Put only **read-only constants** at top level (key/IV/rules), and **never write shared mutable globals inside a hook** (a bare `append` to a global slice or a write to a global map crashes with a data race); aggregate with `sync.Map`/`sync.NewMutex()` or `db.*`/`risk.*`.
- For front-end encryption hacks and showing the user plaintext: see section 5 of [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) for the combination recipes (`examples/combo-*.yak`).

## Reference sources

This library was distilled from Yak Project WeChat articles (`yak-project-public`) and the official yaklang.github.io docs. All hook signatures follow the yaklang source (`common/yak/hook_mixed_plugin_caller.go`, `common/yak/script_engine_for_fuzz.go`).
