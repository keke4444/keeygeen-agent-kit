---
name: yaklang-toolchain
description: >-
  Yaklang toolchain and plugin verification guide. Explains how to run scripts with the yaklang source engine
  (go run common/yak/cmd/yak.go) and how the four hot-patch/codec verification commands
  (yak hotpatch-mitm / hotpatch-global / hotpatch-webfuzzer / codec-plugin) exercise the MITM / global /
  Web Fuzzer hot patches and right-click codec plugins you wrote along the real gRPC execution path; it also
  covers locating and debugging MITM problems with the yaklang repository source. Use when the user asks
  "how do I verify the plugin I wrote / how do I debug wrong MITM behaviour".
---

# SKILL: Yaklang toolchain and plugin verification

> AI LOAD INSTRUCTION: after writing a hot patch or a codec plugin, the big question is "how do I confirm it
> actually behaves correctly". This page gives two verification routes: 1) the `YAK_MAIN` self-test block
> (the logic proves itself); 2) four `yak` verification commands that run the script against real
> requests/responses along **the same gRPC execution path as the Yakit UI** and print the rewrite evidence.
> It also covers reverse-looking-up hook contracts in the yaklang source and debugging MITM. The commands
> need an engine built from the yaklang repository (see below).

## 0. Related routes

- Entry point: [yak](../yak/SKILL.md)
- The three hot-patch styles: [mitm-hotpatch](../mitm-hotpatch/SKILL.md) / [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) / [global-hotpatch](../global-hotpatch/SKILL.md)
- Right-click codec plugin programming: [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md)
- History data extraction and scanning: [yakit-data-extract-plugin](../yakit-data-extract-plugin/SKILL.md)

## 1. Run scripts with the source engine (the go run workflow)

```bash
cd /Users/v1ll4n/Projects/yaklang
# run any .yak (with the newest engine capabilities)
go run common/yak/cmd/yak.go path/to/script.yak

# build once and reuse; much faster
go build -o /tmp/yak ./common/yak/cmd/yak.go
/tmp/yak path/to/script.yak
```

Pass criteria: finishes within 10 seconds, every `assert` passes, `log` entirely in English, `... self test passed` printed.

## 2. The four verification commands (same execution path as Yakit gRPC)

These commands feed the script into **the same hook execution chain the engine really uses** (`MixPluginCaller` / `MutateHookCaller` /
codec `handle`) rather than a separate simulation, so "the command passes == it also passes inside Yakit".

| Command | What it verifies | Underlying path |
| --- | --- | --- |
| `yak hotpatch-mitm` | MITM hot patch | `NewMixPluginCaller().LoadHotPatch` + `CallHijackRequest/ResponseEx` + `Mirror` + `HijackSaveHTTPFlow` |
| `yak hotpatch-global` | global hot patch | as above, plus `CallBeforeRequest/AfterRequest` (global pipeline order) |
| `yak hotpatch-webfuzzer` | Web Fuzzer hot patch | the `beforeRequest/afterRequest/mirrorFlow/retryHandler/customFailureChecker` returned by `MutateHookCaller` + the `{{yak(...)}}` fuzztag |
| `yak codec-plugin` | right-click codec plugin | runs the script and calls `handle(input)` |

### 2.1 hotpatch-mitm / hotpatch-global

```bash
# prepare a raw request file
printf 'POST /api/order/create HTTP/1.1\r\nHost: shop.example.com\r\nContent-Type: application/json\r\n\r\n{"amount":100,"product_id":42}' > /tmp/req.txt

yak hotpatch-mitm --script skills/mitm-hotpatch/examples/hijack-request.yak --request /tmp/req.txt
```

The output prints evidence such as the original request / rewritten request / drop state / recorded tag. Add a response to verify response hijacking:

```bash
yak hotpatch-mitm --script x.yak --request /tmp/req.txt --response /tmp/rsp.txt [--https] [--url URL]
```

`hotpatch-global` takes the same arguments and additionally drives `beforeRequest`/`afterRequest`, which suits verifying site-wide transparent encryption scripts.

### 2.2 hotpatch-webfuzzer

```bash
# verify beforeRequest/afterRequest/retryHandler/customFailureChecker
yak hotpatch-webfuzzer --script x.yak --request /tmp/req.txt --response /tmp/rsp.txt

# verify a {{yak(...)}} fuzztag defined in the script
yak hotpatch-webfuzzer --script skills/webfuzzer-hotpatch/examples/fuzztag-handle.yak \
    --request /tmp/req.txt --fuzztag '{{yak(hash|md5,hello)}}'
# -> rendered-fuzztag: [5d41402abc4b2a76b9719d911017c592]
```

### 2.3 codec-plugin (right-click codec)

```bash
yak codec-plugin --script skills/yaklang-toolchain/examples/codec-rot13.yak --input "Hello, Yak!"
# -> output (len=11): Uryyb, Lnx!

# reading the input from a file works too
yak codec-plugin --script x.yak --input-file /tmp/payload.bin
```

Example: [examples/codec-rot13.yak](examples/codec-rot13.yak); for programming and using a right-click codec plugin see
[yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md).

## 3. Debug MITM problems with the yaklang repository

When a hook behaves differently from what you expect, or you are unsure of a hook's signature/semantics, reading the source is fastest:

```bash
cd /Users/v1ll4n/Projects/yaklang

# 1) look up hook signatures and how they are called (MITM/global both live here)
grep -n "CallHijackRequest\|CallHijackResponseEx\|hijackSaveHTTPFlow\|MirrorHTTPFlow" \
    common/yak/hook_mixed_plugin_caller.go

# 2) look up the six Web Fuzzer hook closure definitions
grep -n "beforeRequest\|afterRequest\|retryHandler\|customFailureChecker" \
    common/yak/script_engine_for_fuzz.go

# 3) find an existing test case to use as a sample
grep -rn "LoadHotPatch\|hijackHTTPRequest" --include="*_test.go" common/
```

Debugging notes:

- On the engine side, MITM hijack hooks' `forward`/`drop` are `func() interface{}` wrapped by `constClujore`
  (see `common/yakgrpc/grpc_mitm.go`); in a script `forward(pkt)` writes the rewritten packet back and `drop()` discards it.
- `IsPassed(url)` decides whether the hook fires according to the filter; by default (no filter) it passes.
- Use `desc(obj)` in the script to print an object's methods/fields and confirm `flow.AddTag` / `flow.Red()` and friends exist.
- Reproducing a problem: save the offending request to a file and watch the rewrite evidence step by step with
  `yak hotpatch-mitm --script ... --request ...` — far faster than clicking around in the UI.

## 4. How to verify the plugin you wrote (recommended loop)

```mermaid
flowchart LR
    W[write hook + YAK_MAIN self-test] --> S[yak file.yak self-test passes]
    S --> C[run yak hotpatch-* against real requests]
    C --> E[stdout evidence matches expectations]
    E --> P[paste back into Yakit]
```

1. Write `if YAK_MAIN { runSelfTest() }` first and let `yak file.yak` prove the logic.
2. Feed real requests/responses through the matching `yak hotpatch-*` / `codec-plugin` command and check the stdout evidence.
3. Once the evidence is right, paste the script back into Yakit — `YAK_MAIN=false`, the self-test block does not run, safe.

> To batch-verify every script in the library and land the evidence, see `yak-skills/scripts/validate-skills.yak`; for
> supplementary evidence on a real proxy chain with the `mitm` module, see `yak-skills/scripts/mitm-live-demo.yak`.

## 5. Where the commands live (for contributing/troubleshooting)

- Command definitions: `yaklang/common/yak/cmd/yakcmds/hotpatch.go` (exports `HotPatchValidatorCommands`).
- Registration point: `yaklang/common/yak/cmd/yak.go` (`cliGroup("Hot Patch Validators", ...)`).
- Unit tests: `yaklang/common/yak/cmd/yakcmds/hotpatch_test.go`
  (`go test ./common/yak/cmd/yakcmds/ -run 'HotPatch|Codec'`).
