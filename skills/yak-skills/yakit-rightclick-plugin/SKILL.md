---
name: yakit-rightclick-plugin
description: >-
  Usage and programming techniques for Yakit right-click plugins (codec plugins). Explains that a codec
  plugin only needs one handle(input) function, and that with plugin type codec plus the "use in packet
  right-click" switch (tag: allow-custom-context-menu-execute) it shows up in the right-click menu of any
  HTTP editor; also covers the special contract where input=flow id on History right-click (single/multiple
  selection) (you can look up the packet by id to extract the host's full path/parameter names, with a
  yakit.SetProgress progress bar and the db Yield channel), stacking cli parameters onto a codec plugin to
  get a dropdown selection (extract Path/parameter names/Cookie), doing "weird transforms" on a Web Fuzzer
  selection, and how to verify with the yak codec-plugin command. Use when the user asks "how do I write a
  right-click plugin / how do codec plugins work / how do I extract data from the History right-click menu /
  Web Fuzzer right-click transforms / codec with parameters". Right-click plugins are the fastest way to
  write small tools.
---

# SKILL: Yakit Right-Click Plugins (codec) Usage and Programming

> AI LOAD INSTRUCTION: The codec plugin is the lowest-cost way to write a "small tool" in Yakit — **all you
> need is one `handle(input)` function**. Set the plugin type to `codec` and turn on the "use in packet
> right-click" switch, and it will appear in the right-click menu of every HTTP editor such as MITM/History/
> Web Fuzzer, receiving the currently selected text as `input` and displaying the return value of `handle`.
> This page covers how to enable it, the programming contract, the two-level menu on Web Fuzzer right-click,
> and the command-line verification loop.

## 0. Related Routes

- Main entry: [yak](../yak/SKILL.md)
- Native plugins (yak/mitm) + cli parameter system: [yakit-native-plugin](../yakit-native-plugin/SKILL.md)
- Verification toolchain: [yaklang-toolchain](../yaklang-toolchain/SKILL.md) (`yak codec-plugin` command)
- History data extraction/wordlists/sending packets: [yakit-data-extract-plugin](../yakit-data-extract-plugin/SKILL.md)
- Database / Payload wordlists: [yaklang-database](../yaklang-database/SKILL.md)
- Three kinds of hot patching: [mitm-hotpatch](../mitm-hotpatch/SKILL.md) / [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) / [global-hotpatch](../global-hotpatch/SKILL.md)

## 1. The Only Contract of a codec Plugin: handle(input)

```yak
// A minimal working codec plugin: Base64-encode the selected text
handle = func(input /* string: the currently selected text */) {
    return codec.EncodeBase64(input)   // the return value is the result after right-click execution
}
```

- The entry function is always named `handle`; its argument is the selected text (string), and it returns a string.
- When there is no selection, it receives the entire editor content.
- Inside `handle` you can use any yaklang library (`codec` / `str` / `json` / `re` / `poc` ...).
- Backend execution is exactly that one line `handle(input)` (`SafeCallYakFunction(ctx, "handle", [input])`),
  and the CLI and the Yakit UI follow the **exact same** execution path.

## 2. How to Make It Appear in the Right-Click Menu (key: one tag)

In the Yakit plugin editor:

1. Set the plugin type to **codec**.
2. Turn on the **"use in packet right-click"** switch.

That switch is essentially adding a tag to `YakScript.Tags`:

| Switch label | Tag value | Effect |
| --- | --- | --- |
| Use in packet right-click | `allow-custom-context-menu-execute` | Appears under right-click → **Plugin Extensions** submenu (codec plugins) |
| HTTP packet mutation | `allow-custom-http-packet-mutate` | Appears under right-click → **HTTP Packet Mutation** (mutates the whole packet) |
| Single history record processing | `allow-custom-single-history-mutate` | Available on right-click of a single record in History |
| Multiple history record processing | `allow-custom-multiple-history-mutate` | Available on right-click of multiple selected records in History |

> On editor right-click, Yakit calls `QueryYakScript({Type:'codec', Tag:['allow-custom-context-menu-execute']})`
> to pull every codec plugin carrying that tag and inject it into the **Plugin Extensions / AI Tools** menu.
> Saving a plugin triggers `onRefPluginCodecMenu` to reload the menu.

## 3. What Happens After Clicking (execution chain)

```
selected text → right-click → Plugin Extensions → your plugin
   → onOpenFuzzerModal { text(selected text), scriptName }
   → DebugPlugin { Input: text, PluginName, PluginType: 'codec' }
   → the engine executes the script and calls handle(input)
   → the result streams into the "Codec Result" panel
```

Important behavioral differences:

- **The result of a codec right-click plugin is displayed in a panel (Codec Result), not written back to the editor automatically** — you must copy it manually.
- Only the **built-in "Encode/Decode"** (right-click → Encode/Decode, no plugin needed) and the **HTTP packet mutation plugins**
  (`allow-custom-http-packet-mutate`) directly replace the editor content/whole packet.
- If you want "select and replace", the easiest route in Web Fuzzer is the **encoding/decoding in the selection floating menu** (see section 5).

## 4. Programming Techniques (writing a good right-click plugin)

- **Keep it a pure function**: `handle` depends only on `input`, does not read external state, and its result is predictable and easy to verify.
- **Fail gracefully without throwing**: on decode failure return a friendly message string rather than panicking; that is a better right-click experience.
  ```yak
  handle = func(input) {
      raw, err = codec.DecodeBase64Url(input)
      if err != nil { return "decode failed: " + input }
      return string(raw)
  }
  ```
- **Use the codec library well**: `EncodeBase64/DecodeBase64/EncodeBase64Url/DecodeBase64Url`, `UnicodeDecode`,
  and all kinds of hashes/symmetric encryption live in `codec`; most small tools are a one-liner.
- **Prefer reversibility**: for encode/decode tools, ensure `handle(handle(x))` or paired encode/decode, so switching back and forth is easy.
- **Self-test before publishing**: write `if YAK_MAIN { runSelfTest() }` and run assertions with `yak file.yak`;
  note that `handle` must not be wrapped in `YAK_MAIN` (it needs to be registered permanently) — put only the self-test in the guard block.

## 5. Right-Click in the Web Fuzzer Editor (two-level menu)

The Web Fuzzer request editor has two interaction surfaces, both able to invoke encoding/decoding and plugins:

### A. Monaco Native Right-Click Menu

Pop up on right-click; the groups include:

- **Encode / Decode**: built-in codecs (base64/url/hex/...); after selecting you can "Replace content" to write back to the editor.
- **HTTP Packet Mutation**: invokes plugins with `allow-custom-http-packet-mutate` to mutate the whole packet.
- **Plugin Extensions / AI Tools**: invokes codec plugins with `allow-custom-context-menu-execute` (result goes to the panel).
- **Insert tags/wordlists**: insert null bytes, temporary/Fuzz wordlists, `{{yak:dyn(...)}}` hot-patch tags, file tags, etc.

### B. Selection Floating Action Bar (most used)

When you select a piece of text, an action bar floats up beside it:

- **Encode**: wrap the selected text into a fuzztag and **replace the selection**, e.g. selecting `admin` → `{{base64enc(admin)}}`,
  which the Fuzzer engine renders when sending.
- **Decode / Smart decode**: go through `AutoDecode` to identify the encoding automatically and recover the plaintext; click "Replace" to write back.
- **Plugin / AI**: likewise feed the selected text to a codec plugin (result goes to the panel).

> Rule of thumb: for "select and replace with a fuzztag" use **floating bar encode**; for "take a look at the decoded result" use **floating bar decode/smart decode**;
> for "run your own complex transform" use **right-click → Plugin Extensions → codec plugin**.

## 6. Command-Line Verification (same handle execution as the UI)

```bash
# Build once with the yaklang source engine
cd /Users/v1ll4n/Projects/yaklang && go build -o /tmp/yak ./common/yak/cmd/yak.go

# Verify a codec plugin: feed input to handle and print the return value
/tmp/yak codec-plugin --script skills/yakit-rightclick-plugin/examples/codec-base64-wrap.yak --input "admin:123456"
# -> output: YWRtaW46MTIzNDU2

# Reading input from a file is also supported
/tmp/yak codec-plugin --script x.yak --input-file /tmp/payload.bin
```

`yak codec-plugin` calls `handle(input)` the same way Yakit right-click execution does, so "the command runs == right-click runs too".

## 7. History Right-Click: input Is a flow id, Not Text (important contract)

On a normal HTTP editor right-click `input` is the selected text; but when running a codec plugin from **a right-click on a History table row**,
the `input` Yakit passes in is that record's **flow id** (verified, see the yakit source
`components/HTTPFlowTable/useHTTPFlowTableContextMenu.tsx`):

| Scenario | tag (switch) | input passed to handle |
| --- | --- | --- |
| History single-row right-click | `allow-custom-single-history-mutate` (for history right-click (single)) | a single id, e.g. `"1287"` |
| History multi-row right-click | `allow-custom-multiple-history-mutate` (for history right-click (multiple)) | comma-joined ids, e.g. `"1287,1290,1305"` |

> In the frontend `onOpenFuzzerModal` event: for single selection `text = \`${rowData.Id}\``, for multiple selection
> `text = selectedRowKeys.join(',')`, carrying along the `params` (cli parameters) declared by the script.

Once you have the ids, use the db Yield channel to look up the packets and then extract:

```yak
handle = func(input) {
    ids = parseIds(input)                          // "1287,1290" -> [1287, 1290]
    for flow in db.QueryHTTPFlowsByID(ids...) {     // Yield channel, backed by yakit.YieldHTTPFlows
        host = hostOf(flow.Url)
        for f in db.QueryHTTPFlowsByKeyword(host) { // all historical traffic for that host
            req = codec.StrconvUnquote(f.Request)~  // flow.Request is quoted; it must be restored
            // ... extract path / parameter names / cookie
        }
    }
}
```

### Progress Bar: yakit.SetProgress

When the extraction volume is large, use `yakit.SetProgress(0~1)` to show progress in the execution panel (`SetProgressEx(id, f)` supports multiple):

```yak
total = len(hosts); done = 0
for host in hosts {
    yakit.SetProgress(float(done) / float(total))   // note that yak's for i,v in slice yields (element,nil); you must count the index yourself
    // ... extract
    done++
}
yakit.SetProgress(1.0)
```

> Complete and runnable: [examples/codec-history-extract-paths.yak](examples/codec-history-extract-paths.yak)
> (`yak <file>` self-tests the pure logic; `--real <id>` runs the full chain of flow id -> packet -> extraction against real History).

## 8. codec Plugin + cli Parameters (let the user choose "what to extract")

A codec plugin can also declare `cli` parameters: on History right-click, Yakit first pops up a parameter form, and executes `handle` after the user fills it in.
Use `cli.StringSlice + setSelectOption + setMultipleSelect(false)` to build an "extraction item" dropdown:

```yak
MODE_SEL = cli.StringSlice("mode",
    cli.setVerboseName("Extraction item"),
    cli.setSelectOption("Extract Path", "path"),
    cli.setSelectOption("Extract parameter names", "param"),
    cli.setSelectOption("Extract Cookie", "cookie"),
    cli.setMultipleSelect(false), cli.setDefault("path"))
cli.check()
MODE = "path"
if len(MODE_SEL) > 0 { MODE = MODE_SEL[0] }

handle = func(input) {     // input is still the flow id; MODE decides what the form extracts
    // ... extract per MODE; optionally db.SavePayload to persist a wordlist and db.YieldPayload to read it back for reuse
}
```

> Complete and runnable: [examples/codec-cli-extract-selector.yak](examples/codec-cli-extract-selector.yak)
> (self-tests all three modes + Payload wordlist `SavePayload`/`YieldPayload` roundtrip; `--real <id> --mode param` runs against the real database).
> For the cli parameter system, see [yakit-native-plugin](../yakit-native-plugin/SKILL.md).

## 9. Doing "Weird Transforms" on a Web Fuzzer Selection

Select a segment in Web Fuzzer (e.g. a payload), right-click -> Plugin Extensions -> codec plugin; `input` is the selected text,
and you can return any transform. A practical example: per-character mixed encoding (url `%xx` / html `&#d;` / unicode `\uXXXX` / plain, alternating),
yielding "semantically equivalent but structurally odd" variants to probe/bypass simple WAFs:

```yak
handle = func(input) { return weirdTransform(input) }   // "admin" -> a%64&#109;\u0069n
```

> Complete and runnable: [examples/codec-fuzzer-transform.yak](examples/codec-fuzzer-transform.yak).
> For "encode the selection into a fuzztag and replace" use the floating bar encode (see section 5 B); for complex transforms use right-click Plugin Extensions.
> Tip: `log.info` is printf-style; to print content containing `%` use the `log.info("%s", x)` placeholder rather than direct string concatenation.

## 10. Examples (examples/)

| File | What handle does | input | Verification |
| --- | --- | --- | --- |
| [codec-base64-wrap.yak](examples/codec-base64-wrap.yak) | Base64-encode the selected text | selected text | `--input "admin:123456"` |
| [codec-jwt-decode.yak](examples/codec-jwt-decode.yak) | One-click decode of a JWT header+payload | selected text | `--input "eyJ...header.eyJ...payload.sig"` |
| [codec-unicode-unescape.yak](examples/codec-unicode-unescape.yak) | Restore Chinese text from `\uXXXX` | selected text | `--input '\u4e2d\u6587abc'` |
| [codec-timestamp-to-date.yak](examples/codec-timestamp-to-date.yak) | Convert a Unix timestamp to a UTC date | selected text | `--input "1700000000"` |
| [codec-history-extract-paths.yak](examples/codec-history-extract-paths.yak) | Look up packets by flow id -> extract all path/parameter names of the host (progress bar) | flow id | `yak <file>` / `--real 1` |
| [codec-cli-extract-selector.yak](examples/codec-cli-extract-selector.yak) | codec + cli dropdown to pick extraction of Path/parameter names/Cookie + persist a wordlist | flow id + cli | `yak <file>` / `--real 1 --mode param` |
| [codec-fuzzer-transform.yak](examples/codec-fuzzer-transform.yak) | Per-character mixed encoding transform on a Web Fuzzer selection | selected text | `--input "<script>alert(1)</script>"` |

Every example carries a `YAK_MAIN` self-test block, so `yak <file>.yak` proves itself; editor-selection examples can have their evidence reproduced by the
`yak codec-plugin` command. History extraction examples self-test the pure logic with synthetic data, and `--real <id>` runs the real database chain.
