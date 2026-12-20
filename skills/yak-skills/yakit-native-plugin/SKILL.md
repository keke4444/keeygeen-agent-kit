---
name: yakit-native-plugin
description: >-
  Yakit native plugins (yak / mitm types) and the cli argument system. Explains the difference between native
  plugins and hot patches, how cli.* becomes the argument form on Yakit's execution page (String/Int/Bool/Urls/Ports/
  StringSlice dropdown/File etc. plus setRequired/setDefault/setVerboseName/setCliGroup), and three good cases:
  a yak native plugin taking user input through cli, a mitm native plugin passively scanning complex content and
  producing risk, and a mitm + cli interactive plugin loading external arguments (keyword dictionary/scope) to
  drive scanning. Use when the user asks "how do I write a yak/mitm plugin with an argument form, how is cli
  used, how does a mitm plugin do passive scanning".
---

# SKILL: Yakit native plugins (yak / mitm) and cli arguments

> AI LOAD INSTRUCTION: Yakit plugins come in two kinds — "native plugins" (saved as YakScript, with their own
> execution page and argument form) and "hot patches" (inline code in a MITM/Fuzzer tab). This page focuses on
> native plugins plus the `cli` argument system: `cli.*` calls are statically scanned by Yakit into an argument
> form, and at runtime the values the user filled in are injected back into the script. Three runnable cases are
> given: a yak native plugin taking input through cli, a mitm native plugin passively scanning complex content,
> and a mitm + cli interactive plugin loading external arguments. Every example passes `yak <file>` self-test.

## 0. Related routes

- Entry point: [yak](../yak/SKILL.md)
- Every MITM hook and the dedup semantics (from the hot-patch angle, but the hook contract matches native mitm plugins): [mitm-hotpatch](../mitm-hotpatch/SKILL.md)
- Right-click codec plugins + cli selection of what to extract: [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md)
- History data extraction / dictionaries / sending packets: [yakit-data-extract-plugin](../yakit-data-extract-plugin/SKILL.md)
- Database / payload dictionaries / risk: [yaklang-database](../yaklang-database/SKILL.md)
- Verification toolchain: [yaklang-toolchain](../yaklang-toolchain/SKILL.md)

## 1. Native plugin vs hot patch (know the difference first)

| Dimension | Native plugin (this page) | Hot patch |
| --- | --- | --- |
| Form | saved as a YakScript with a name/type/arguments | an inline code snippet in a MITM/Fuzzer tab |
| Arguments | defined with `cli.*`, rendered by Yakit as a form | no separate form; edit the code directly |
| Entry | top-level statements run directly (yak type); the mitm type registers hooks | register hook functions |
| Suits | "finished tools" a team can reuse | ad-hoc traffic rewriting / quick experiments |
| Topic in this library | this page | [mitm-hotpatch](../mitm-hotpatch/SKILL.md) / [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) / [global-hotpatch](../global-hotpatch/SKILL.md) |

> Key point: **a native mitm plugin and a MITM hot patch use the same hook set** (`hijackHTTPRequest` / `mirror*` /
> `hijackSaveHTTPFlow` ...); the contract is in [mitm-hotpatch](../mitm-hotpatch/SKILL.md). The only differences are that a native
> plugin can stack a `cli` argument form and is saved/distributed as a finished product.

## 2. cli arguments → Yakit form controls (the core mapping table)

Every `cli.*` call goes at **top level** (it runs when the module loads) so Yakit can statically scan the arguments. At runtime the engine injects the values the user filled in.

| cli function | Return type | Yakit control | Notes |
| --- | --- | --- | --- |
| `cli.String(name)` | string | single-line text | most used |
| `cli.Text(name)` | string | multi-line text box | long text |
| `cli.Int(name)` | int | number | |
| `cli.Float(name)` | float | number | |
| `cli.Bool(name)` | bool | switch | present means true |
| `cli.Urls(name)` | []string | URL list | auto-prefixes `http(s)://` |
| `cli.Ports(name)` | []int | ports | accepts `80,443,8000-8010` |
| `cli.Hosts(name)` | []string | network targets | expands CIDR |
| `cli.StringSlice(name)` | []string | dropdown/multi-select | pair with `setSelectOption` for a dropdown |
| `cli.File(name)` | []byte | file | reads the file contents |
| `cli.FileOrContent(name)` | []byte | file or text | falls back to text when the file cannot be read |
| `cli.LineDict(name)` | []string | file or multi-line | splits **per line** (not on commas) |
| `cli.YakitPlugin()` | []string | plugin picker | reads `yakit-plugin-file` |
| `cli.Json(name)` | map | complex form | pair with `setJsonSchema` |

Option functions (passed as trailing arguments):

| Option | Effect |
| --- | --- |
| `cli.setRequired(true)` | required; when missing, `cli.check()` prints help and exits |
| `cli.setDefault(v)` | default value |
| `cli.setVerboseName("Chinese name")` | the label shown on the form |
| `cli.setHelp("...")` | help text |
| `cli.setCliGroup("group name")` | argument grouping |
| `cli.setSelectOption("display","value")` | dropdown option (`cli.StringSlice` only) |
| `cli.setMultipleSelect(false)` | multi-select or not (`cli.StringSlice` only) |

> Finish with **`cli.check()`**: it validates required items and, when one is missing, prints Usage and calls `os.Exit(1)`.

```yak
target = cli.String("target", cli.setVerboseName("target"), cli.setRequired(true))
ports  = cli.Ports("ports", cli.setDefault("80,443"))
mode   = cli.StringSlice("mode",
    cli.setSelectOption("fast", "fast"), cli.setSelectOption("deep", "deep"),
    cli.setMultipleSelect(false), cli.setDefault("fast"))
cli.check()
```

## 3. Three good cases (examples/)

| Case | File | Key point |
| --- | --- | --- |
| yak native plugin taking input through cli | [examples/yak-cli-input.yak](examples/yak-cli-input.yak) | `cli.Urls/Ports/Int/Bool` + `cli.check()`; core logic extracted into pure functions so it can be self-tested |
| mitm native plugin passively scanning complex content | [examples/mitm-passive-scan.yak](examples/mitm-passive-scan.yak) | `mirrorNewWebsitePathParams` scans response bodies for phone numbers/ID numbers/JWT/AKSK and raises `risk.NewRisk` on a hit |
| mitm + cli interactive loading of external arguments | [examples/mitm-cli-interactive.yak](examples/mitm-cli-interactive.yak) | `cli.LineDict` reads an external keyword dictionary + `cli.String` restricts the scope; the hook closure captures both and drives scanning |

### 3.1 yak native plugin + cli (case 1)

The entry point of a yak-type plugin is its **top-level statements** (yak never calls `func main()` automatically). A real plugin reads its cli arguments at top level and then runs the main flow:

```yak
func runPlugin() {
    targets = cli.Urls("target", cli.setRequired(true))
    ports = cli.Ports("ports", cli.setDefault("80,443"))
    cli.check()
    // ... scan/send with the arguments
}
runPlugin()   // real plugin: called directly at top level
```

Extract the core logic (target normalization, dedup) into **pure functions** so the `YAK_MAIN` self-test block can assert repeatably without a command line or network.

### 3.2 mitm native plugin passive scanning (case 2)

A mitm plugin does not write `main`; it **registers hooks**. For passive scanning, `mirrorNewWebsitePathParams` is the first choice (deduplicated by path + parameter structure, cheap on CPU, read-only so forwarding is unaffected):

```yak
mirrorNewWebsitePathParams = func(isHttps, url, req, rsp, body) {
    for f in scanSensitive(string(body)) {      // scanSensitive is a pure function, self-testable
        risk.NewRisk(url, risk.title(...), risk.type("info-leak"),
            risk.severity("low"), risk.payload(f.value))
    }
}
```

- Keep the rule table at top level as a **read-only constant** (never modify globals inside a concurrent hook — that is a data race).
- A hit produces `risk.NewRisk(...)`, visible in Yakit's "Risks and vulnerabilities" panel.
- Self-test only the pure `scanSensitive` logic and do not call `risk` (avoids writing to the store).

### 3.3 mitm + cli interactive (case 3)

The same mitm plugin, with the "keyword dictionary" and "scope" turned into cli arguments, so a new target needs no code change:

```yak
KEYWORDS = cli.LineDict("keywords", cli.setDefault("password\ntoken\nsecret"))  // read at top level
SCOPE    = cli.String("scope", cli.setDefault(""))
cli.check()

mirrorHTTPFlow = func(isHttps, url, req, rsp, body) {   // the closure captures KEYWORDS/SCOPE
    if !inScope(url, SCOPE) { return }
    for kw in matchKeywords(string(rsp), KEYWORDS) { risk.NewRisk(url, ...) }
}
```

> Collaboration note: cli loads **once at top level**, and the hook closure reuses those values on every call. `cli.LineDict` splits
> per **line**; to support CSV, flatten it yourself with `str.Split(line, ",")` (see `flattenKeywords` in the example).

## 4. Standard shape: entry + YAK_MAIN self-test

```yak
// yak type: top-level execution; mitm type: register hooks + top-level cli
mirrorHTTPFlow = func(isHttps, url, req, rsp, body) { /* ... */ }

func runSelfTest() { /* verify with pure functions + mock data + asserts */ }

if YAK_MAIN {
    runSelfTest()
}
```

`YAK_MAIN` is a global boolean injected by the engine:

- `yak xxx.yak` from the command line: `YAK_MAIN = true` -> the self-test runs.
- Yakit loading a plugin: top-level cli/hook registration runs as usual, and the self-test block runs only if guarded in.

> Note: `cli.Args()` always includes the script filename (length >= 1). To tell "self-test" from "real run with arguments", test
> `len(cli.Args()) > 1` (see `yak-cli-input.yak`).

## 5. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
# self-test (defaults/pure logic)
yak skills/yakit-native-plugin/examples/yak-cli-input.yak
# feel real argument injection
yak skills/yakit-native-plugin/examples/yak-cli-input.yak --target "yaklang.com,example.com:8443" --ports 80,443 --probe
```

Pass criteria: finishes within 10 seconds, every `assert` passes, `log` entirely in English, `... self test passed` at the end.
A native mitm plugin can be verified further by feeding real requests through `yak hotpatch-mitm` (see [yaklang-toolchain](../yaklang-toolchain/SKILL.md)).

## Reference sources

- cli argument system: `yaklang/common/utils/cli/cli.go` (CliExports)
- mitm hook contract: `yaklang/common/yak/hook_mixed_plugin_caller.go`
- risk API: `yaklang/common/yak/yaklib/risk.go` (`risk.NewRisk` / `risk.title` / `risk.severity` ...)
- Training-material cross-reference: `yaklang-ai-training-materials/library-usage/cli`, `.../risk`
