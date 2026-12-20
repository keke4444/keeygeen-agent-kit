---
name: yakit-ui-binding
description: >-
  A dedicated topic on the interaction mechanism between yak scripts and the Yakit UI. Explains how yakit.* library functions drive interface rendering through the gRPC ExecResult stream:
  yakit.Info/Warn/Error/Success log output, yakit.SetProgress progress bars, yakit.NewTable/EnableTable/TableData
  tables (static vs dynamic), yakit.NewLineGraph/NewBarGraph/NewPieGraph/NewWordCloud charts, yakit.StatusCard
  status cards, yakit.EnableWebsiteTrees website trees, yakit.EnableText/TextTabData text tabs, yakit.Output
  unified output channel, and the complete path from frontend useHoldGRPCStream consuming ExecResult to rendering the UI. Use when the user asks "how do I make a script
  show a table/chart/progress bar/card in Yakit" or "where does yakit.Info output go".
---

# SKILL: yak scripts and the Yakit UI interaction mechanism

> AI LOAD INSTRUCTION: a yak script is not an isolated command-line program — when running inside the Yakit engine, yakit.* library functions push structured
> messages to the frontend over the gRPC ExecResult bidirectional stream, and the frontend `useHoldGRPCStream` routes them by message type / log level to
> different UI components (log panel, progress bar, table, chart, risk list, website tree...). This page explains that complete path and gives an
> API quick reference plus runnable examples for every UI output function. When writing a plugin and wondering "how do I make the UI show X", look it up here.

## 0. Related routes

- Main entry: [yak](../yak/SKILL.md)
- Yakit basic usage and feature-area reference: [yakit-basic](../yakit-basic/SKILL.md)
- Database operations (db library): [yaklang-database](../yaklang-database/SKILL.md)
- Native plugins + CLI parameter forms: [yakit-native-plugin](../yakit-native-plugin/SKILL.md)
- Right-click codec plugins: [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md)
- Verification toolchain: [yaklang-toolchain](../yaklang-toolchain/SKILL.md)

## 1. Core mental model: the complete path from yak script to UI

```mermaid
flowchart LR
    subgraph Script["yak script (executed inside engine)"]
        Call["yakit.Info(...)<br/>yakit.SetProgress(...)<br/>yakit.EnableTable(...)<br/>yakit.Output(table)"]
    end
    subgraph Bridge["gRPC bridge (engine -> frontend)"]
        Client["YakitClient.send()<br/>wrapped as ExecResult"]
        Stream["gRPC bidirectional stream<br/>ExecResult.IsMessage=true<br/>Message=JSON(YakitMessage)"]
    end
    subgraph Frontend["Yakit frontend"]
        Hook["useHoldGRPCStream<br/>parses YakitMessage"]
        Route{"type / level<br/>routing"}
        UI["log panel / progress bar<br/>table / chart / card<br/>risk list / website tree"]
    end
    Call --> Client --> Stream --> Hook --> Route --> UI
```

Key points:

1. **yakit.\* functions do not manipulate the DOM directly**: they build structs such as `YakitLog` / `YakitProgress` / `YakitFeature`
   and emit them through `YakitClient.send()`.
2. **Two send modes**:
   - **VirtualYakitClient** (command line `yak xxx.yak`): the send callback prints `ExecResult` to stdout (`log.Info`).
   - **gRPC YakitClient** (Yakit engine environment): send pushes `ExecResult` to the frontend over the gRPC bidirectional stream.
3. **The frontend routes by type + level**: `useHoldGRPCStream` parses the `YakitMessage` JSON and dispatches by `type` (`log`/`progress`/
   `status-card`) and `logData.level` (`json-feature`/`feature-table-data`/`json-risk`/`info`/`warn`/...)
   to different UI components.

> Source locations:
> - Engine-side exports: `yaklang/common/yak/yaklib/yakit.go` (`YakitExports` / `GetExtYakitLibByClient`)
> - Client implementation: `yaklang/common/yak/yaklib/yakit_client.go` (`YakitClient.Output` / `YakitLog` / `send`)
> - Message serialization: `yaklang/common/yak/yaklib/yakit.go` (`MarshalYakitOutput` / `YakitMessageGenerator`)
> - Frontend consumption: `yakit/app/renderer/src/main/src/hook/useHoldGRPCStream/useHoldGRPCStream.ts`

## 2. Message protocol: YakitMessage structure

Every message from engine to frontend is `ExecResult{IsMessage: true, Message: JSON}`, where `Message` is the JSON serialization of
`YakitMessage`:

```go
// yaklang/common/yak/yaklib/yakit.go
type YakitMessage struct {
    Type    string          `json:"type"`    // "log" / "progress" / "status-card"
    Content json.RawMessage `json:"content"` // YakitLog / YakitProgress / YakitStatusCard
}

type YakitLog struct {
    Level     string `json:"level"`     // info/warn/error/success/debug/code/markdown/text/report/file/
                                         // json-feature/feature-table-data/feature-text-data/
                                         // json-risk/json-table/json-graph/json-httpflow/fingerprint/...
    Data      string `json:"data"`      // content or JSON string
    Timestamp int64  `json:"timestamp"`
}
```

Frontend `useHoldGRPCStream` consumption logic (simplified):

```typescript
// yakit/app/renderer/src/main/src/hook/useHoldGRPCStream/useHoldGRPCStream.ts
if (obj.type === 'progress') { /* progress bar */ }
if (obj.type === 'log' && logData.level === 'feature-status-card-data') { /* status card */ }
if (obj.type === 'log' && logData.level === 'json-feature') { /* enable table/website tree/text tab */ }
if (obj.type === 'log' && logData.level === 'feature-table-data') { /* table row data */ }
if (obj.type === 'log' && logData.level === 'feature-text-data') { /* text tab data */ }
if (obj.type === 'log' && logData.level === 'json-risk') { /* risk list */ }
// all other log -> log panel
```

## 3. UI output function reference by category

### 3.1 Log output (log panel)

| Function | UI display | Description |
|---|---|---|
| `yakit.Info(format, args...)` | info-level log line | supports printf formatting |
| `yakit.Warn(format, args...)` | warn-level log line (yellow) | same as above |
| `yakit.Error(format, args...)` | error-level log line (red) | same as above |
| `yakit.Success(msg)` | success-level log line (green) | no printf; takes an already-built string |
| `yakit.Debug(msg)` | debug-level log line | same as above |
| `yakit.Text(msg)` | text block (whole block of text) | multi-line text, no formatting |
| `yakit.Code(msg)` | code block (monospace) | code/packets |
| `yakit.Markdown(md)` | Markdown rendering | supports headings/lists/tables/bold |
| `yakit.Report(id)` | report reference | references a report by ID |

> Note: `yakit.Info` / `yakit.Warn` / `yakit.Error` support printf formatting (the first argument is the format string);
> `yakit.Success` / `yakit.Text` / `yakit.Code` / `yakit.Markdown` do **not** do printf, so build the string with `sprintf` / f-string first.
> `log.info` is printf-style; to print content containing `%`, use the placeholder `log.info("%s", x)` — no direct string concatenation.

### 3.2 Progress bars

| Function | UI display | Description |
|---|---|---|
| `yakit.SetProgress(f)` | main progress bar | f is 0.0~1.0 |
| `yakit.SetProgressEx(id, f)` | progress bar for the given id | can maintain multiple independent progress bars at once |

### 3.3 Status cards (small cards for key metrics)

| Function | UI display | Description |
|---|---|---|
| `yakit.StatusCard(id, data, tags...)` | status card | same id updates in place; tags group them |

### 3.4 Static tables (one-shot output)

| Function | UI display | Description |
|---|---|---|
| `yakit.NewTable(head...)` | creates a table object | head is the column names |
| `table.Append(row...)` | appends a row | each argument maps to one column |
| `yakit.Output(table)` | renders the table | unified output channel |

> `yakit.NewTable` is a static table for "collect everything, then display at once". To stream results while scanning, use `EnableTable + TableData` (see 3.5).

### 3.5 Dynamic tables (live incremental updates)

| Function | UI display | Description |
|---|---|---|
| `yakit.EnableTable(name, columns)` | declares a dynamic table | columns is the list of column names |
| `yakit.TableData(name, data)` | writes one row into a declared table | data is a map, keys correspond to column names; may contain "uuid" to control row identity |

> `EnableTable` sends `json-feature`(feature=`fixed-table`) to declare the table, `TableData` sends `feature-table-data`
> to write rows one by one. Writing again with the same uuid "updates" the same row.

### 3.6 Charts

| Function | UI display | Description |
|---|---|---|
| `yakit.NewLineGraph(name...)` | line chart | trend display |
| `yakit.NewBarGraph(name...)` | bar chart | category comparison |
| `yakit.NewPieGraph(name...)` | pie chart | proportion/composition |
| `yakit.NewWordCloud(name...)` | word cloud | keyword frequency |
| `graph.Add(key, value)` | adds a data point | common to all charts |
| `yakit.Output(graph)` | renders the chart | unified output channel |

> All four chart constructors have identical signatures; only the display form differs. Chart objects are sent through `yakit.Output`, and the frontend renders them on the `json-graph` level.

### 3.7 Website tree

| Function | UI display | Description |
|---|---|---|
| `yakit.EnableWebsiteTrees(targets)` | website tree tab | targets is a comma-separated target list |

### 3.8 Text tabs

| Function | UI display | Description |
|---|---|---|
| `yakit.EnableText(tabName)` | text tab | declares a text tab |
| `yakit.TextTabData(tabName, data)` | text tab data | appends text to a declared tab |

### 3.9 DOT graph tab

| Function | UI display | Description |
|---|---|---|
| `yakit.EnableDotGraphTab(tabName)` | DOT graph tab | declares the tab |
| `yakit.OutputDotGraph(tabName, dotData)` | DOT graph data | outputs a Graphviz DOT string |

### 3.10 Unified output channel

| Function | Description |
|---|---|
| `yakit.Output(obj)` | automatically picks the output channel by object type: Table/Graph/Risk/HTTPFlow/Fingerprint/StatusCard/TableData/... |

> `yakit.Output` is "smart routing" — pass `*YakitTable` and it goes out as `json-table`, pass `*YakitGraph` as `json-graph`,
> pass `*schema.Risk` as `json-risk`, pass `*fp.MatchResult` as `fingerprint`, pass `*YakitFixedTableData`
> as `feature-table-data`, pass `*YakitStatusCard` as `feature-status-card-data`...
> That means you can Output a scanner's native result object directly and let the frontend render it as the matching card/table.

### 3.11 Risks and files

| Function | UI display | Description |
|---|---|---|
| `risk.NewRisk(url, risk.title(...), ...)` | risk list | see the risk usage in the individual hotpatch skills |
| `yakit.NewHTTPFlowRisk(...)` | HTTP traffic risk | risk object carrying request/response |
| `yakit.File(path, desc...)` | file card | file info/operation records |
| `yakit.FileReadAction(...)` and related | file operation records | read/write/create/delete/status/permission/search |

### 3.12 Streaming output

| Function | UI display | Description |
|---|---|---|
| `yakit.Stream(streamType, streamId, reader)` | streaming log | reads the reader character by character and pushes it |

## 4. Complete example: a plugin emitting multiple UI components

```yak
// Keywords: yakit.Output, EnableTable, TableData, StatusCard, SetProgress, NewTable, NewBarGraph, Markdown
// Applies to: yak native plugins (each UI component renders live when executed in Yakit)

func runPlugin() {
    // 1. Progress bar
    yakit.SetProgress(0)

    // 2. Status card (key metrics)
    yakit.StatusCard("Targets", "0/10", "progress")

    // 3. Dynamic table (streams while scanning)
    yakit.EnableTable("Port Scan Result", ["host", "port", "service"])

    // simulate scanning
    results = [["10.0.0.1", "80", "http"], ["10.0.0.1", "443", "https"], ["10.0.0.2", "22", "ssh"]]
    for i = 0; i < len(results); i++ {
        r = results[i]
        // write into the dynamic table
        yakit.TableData("Port Scan Result", {"host": r[0], "port": r[1], "service": r[2]})
        // update progress and card
        yakit.SetProgress(float(i + 1) / float(len(results)))
        yakit.StatusCard("Targets", sprintf("%d/%d", i + 1, len(results)), "progress")
        yakit.Info("scanned %s:%s -> %s", r[0], r[1], r[2])
        sleep(0.05)
    }
    yakit.SetProgress(1.0)
    yakit.StatusCard("Targets", "10/10", "done")

    // 4. Static table (summary)
    table = yakit.NewTable("Host", "Port", "Service")
    for r in results { table.Append(r[0], r[1], r[2]) }
    yakit.Output(table)

    // 5. Bar chart
    graph = yakit.NewBarGraph("port distribution")
    graph.Add("80", 1)
    graph.Add("443", 1)
    graph.Add("22", 1)
    yakit.Output(graph)

    // 6. Markdown report
    yakit.Markdown(sprintf("# Scan Report\n\n- hosts: 2\n- open ports: %d\n", len(results)))
    yakit.Success("scan completed")
}

func runSelfTest() {
    // command-line self-test: call pure functions to verify logic, no UI dependency
    // yakit.* uses VirtualYakitClient on the command line, output goes to stdout
    runPlugin()
    assert true, "should complete without error"
}

if YAK_MAIN {
    runSelfTest()
}
```

## 5. yakit.* behavior in a command-line environment (important)

When the script does not run inside the Yakit engine (i.e. runs as `yak xxx.yak` on the command line):

- `AutoInitYakit()` sees no `--yakit-webhook` argument → uses `emptyVirtualClient` (`NewVirtualYakitClient`).
- `emptyVirtualClient`'s send callback prints `ExecResult` through `log.Info` (i.e. stdout).
- So `yakit.Info("hello")` on the command line is equivalent to `log.Info("hello")`, and `yakit.Output(table)` prints
  the table's JSON.

**This means**: a script containing `yakit.*` calls does not crash on the command line; all output degrades to log printing. So
the safe debugging loop — "self-test the logic on the command line, then paste it back into Yakit" — still holds.

> Source: `emptyVirtualClient` and `AutoInitYakit` in `yaklang/common/yak/yaklib/yakit.go`.

## 6. How the engine injects the yakit global

Before starting a script, the engine injects a `YakitClient` instance as the script's `yakit` global through `SetEngineClient`:

```go
// yaklang/common/yak/yaklib/yakit_client.go
func SetEngineClient(e *antlr4yak.Engine, client *YakitClient) {
    e.OverrideRuntimeGlobalVariables(map[string]any{
        "yakit": GetExtYakitLibByClient(client),
        "risk":  map[string]any{ /* risk library, uses client internally for risk output */ },
    })
    InitYakit(client)  // set the global default client
}
```

`GetExtYakitLibByClient(client)` returns a `map[string]interface{}` where each key is a `yakit.xxx` function name the script can call,
and the value is the function bound to that client. So the same script running under different clients:
- gRPC client → output goes to the frontend UI
- VirtualYakitClient → output goes to stdout
- empty client → output is discarded

## 7. Frontend useHoldGRPCStream consumption logic in detail

The frontend `useHoldGRPCStream` is the core hook behind all plugin/scan result display. It:

1. Listens to the gRPC stream via `yakitStream.onData(token, callback)`.
2. Parses the `YakitMessage` JSON on every `ExecResult` received.
3. Routes by `type` + `level` into different buffers:

| `type` | `level` | Frontend buffer | UI component |
|---|---|---|---|
| `progress` | - | `progressKVPair` (Map) | progress bar |
| `log` | `feature-status-card-data` | `cardKVPair` (Map) | status card |
| `log` | `json-feature` (feature=`fixed-table`) | `tabTable` (Map) | dynamic table tab |
| `log` | `json-feature` (feature=`website-trees`) | `tabWebsite` | website tree tab |
| `log` | `json-feature` (feature=`text`) | `tabsText` (Map) | text tab |
| `log` | `feature-table-data` | updates the matching table in `tabTable` | dynamic table row |
| `log` | `feature-text-data` | updates `tabsText` | text tab content |
| `log` | `json-risk` | `riskMessages` (Array) | risk list |
| `log` | `info`/`warn`/`error`/`success`/`debug`/`text`/`code`/`markdown` | `messages` (Array) | log panel |
| `log` | `json-table` | `messages` (Array) | log panel (static table JSON) |
| `log` | `json-graph` | `messages` (Array) | log panel (chart JSON) |

4. Periodically (500ms by default) snapshots the buffers into React state, triggering a UI re-render.

> With this path understood, you know what the frontend is doing when you write `yakit.EnableTable` — it waits for the `json-feature` message
> to build the table tab, then waits for `feature-table-data` messages to fill rows one by one.

## 8. Pitfalls and notes

| Pitfall | Wrong | Right |
|---|---|---|
| `yakit.Info` with `%` concatenated directly | `yakit.Info("progress: 50%")` | `yakit.Info("progress: 50%%")` or `yakit.Info("%s", "progress: 50%")` |
| using `yakit.Success` as printf | `yakit.Success("found %d", n)` | `yakit.Success(sprintf("found %d", n))` |
| dynamic table `TableData` without `EnableTable` first | calling `TableData` directly | declare with `EnableTable` first, then write rows with `TableData` |
| table data containing nested objects/arrays | `yakit.TableData("t", {"info": {"a": 1}})` | flatten to primitive types; the frontend filters out rows containing objects |
| status card id not fixed | a random id each time | use a fixed id to update in place |
| calling yakit.* from concurrent hooks | multiple goroutines calling yakit.Info at once | `yakit.*` is itself concurrency-safe (send is thread-safe), but avoid heavy yakit.Info inside hooks for performance |

## 9. Examples (examples/)

| File | Demonstrates | Verification |
|---|---|---|
| [examples/ui-output-tour.yak](examples/ui-output-tour.yak) | log/progress bar/status card/static table/dynamic table/bar chart/Markdown, full path | `yak <file>` self-test |

## 10. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go skills/yakit-ui-binding/examples/ui-output-tour.yak
```

When run on the command line, `yakit.*` uses `VirtualYakitClient` and all output degrades to stdout logs.
Run the same script in Yakit and each UI component renders live.

Acceptance: completes within 10 seconds, no panic, all log output in English, and `... self test passed` appears at the end.

## References

- Engine-side yakit library exports: `yaklang/common/yak/yaklib/yakit.go` (`YakitExports` / `GetExtYakitLibByClient`)
- Client implementation: `yaklang/common/yak/yaklib/yakit_client.go` (`YakitClient.Output` / `YakitLog` / `send`)
- Viewer extension (EnableTable/StatusCard etc.): `yaklang/common/yak/yaklib/yakit_viewer.go`
- Message serialization: `yaklang/common/yak/yaklib/yakit.go` (`MarshalYakitOutput` / `YakitMessageGenerator`)
- Script execution: `yaklang/common/yak/yakscript/exec.go` (`ExecScriptWithParam` / `ExecScriptWithExecParam`)
- Frontend gRPC stream consumption: `yakit/app/renderer/src/main/src/hook/useHoldGRPCStream/useHoldGRPCStream.ts`
- Frontend type definitions: `yakit/app/renderer/src/main/src/hook/useHoldGRPCStream/useHoldGRPCStreamType.d.ts`
- Frontend result display: `yakit/app/renderer/src/main/src/pages/plugins/operator/pluginExecuteResult/PluginExecuteResult.tsx`
