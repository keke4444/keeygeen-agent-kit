---
name: yakit-basic
description: >-
  Basic Yakit usage guide. Use when the user needs to know what Yakit is, how to install it, what each UI
  area does, how the engine relates to the frontend, and how to get started with Yakit from scratch. Covers
  the architecture overview (engine + Electron frontend + gRPC channel), the three UI modes
  (Classic / Security Expert / Scan), a route table of core functional areas (MITM / Web Fuzzer / Codec /
  port scanning / plugins / database, etc.), engine connection and project switching, and entry points to
  the most common beginner questions. Enter when the user asks "how do I use Yakit / where is a certain
  feature / the engine won't connect".
---

# SKILL: Basic Yakit Usage

> AI LOAD INSTRUCTION: Yakit is the graphical security testing platform from the Yak Project, composed of an
> Electron frontend and a yaklang engine backend, which communicate over gRPC. This page is the entry guide
> to "what is on the Yakit UI, what each functional area does, and how to connect the engine". For writing
> plugins/hot-patch scripts, route to the corresponding topic skill (see the route table in section 6); this
> page covers only the UI and basic usage.

## 0. Related Routes

- Main entry: [yak](../yak/SKILL.md)
- Script and UI interaction mechanisms (how `yakit.*` library functions drive UI display): [yakit-ui-binding](../yakit-ui-binding/SKILL.md)
- Hot patching and plugin programming: [mitm-hotpatch](../mitm-hotpatch/SKILL.md) / [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) / [global-hotpatch](../global-hotpatch/SKILL.md)
- Native plugins + cli parameter forms: [yakit-native-plugin](../yakit-native-plugin/SKILL.md)
- Right-click codec plugins: [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md)

## 1. Architecture Overview (understand the three layers first)

```mermaid
flowchart LR
    subgraph Frontend["Yakit frontend (Electron + React)"]
        UI["UI interaction<br/>MITM/Fuzzer/Codec/scan/plugins..."]
    end
    subgraph Engine["yaklang engine (local process)"]
        GRPC["gRPC Server<br/>yakgrpc"]
        Lang["Yaklang script engine<br/>common/yak"]
        Libs["Built-in libraries<br/>poc/codec/db/risk/synscan..."]
    end
    UI <-->|"gRPC bidirectional stream<br/>ExecResult / request-response"| GRPC
    GRPC --> Lang
    Lang --> Libs
    Libs -->|"SQLite/GORM"| DB[("Project database<br/>profile/project")]
```

Key points:

- **The engine is a separate process**: the yaklang engine is a locally started gRPC service (the port is chosen automatically by the engine), and the frontend Electron app
  communicates with it over a gRPC bidirectional stream. The engine performs all the heavy lifting — running yak scripts, scanning, the MITM proxy, sending packets, and so on.
- **The frontend is the display and interaction layer**: the Yakit frontend (React + Electron) executes no security logic; it translates user actions into gRPC requests and
  renders the `ExecResult` stream returned by the engine into UI components such as logs, tables, charts, and risk cards.
- **There are two database layers**:
  - The `profile` database: global configuration, plugin scripts (YakScript), Payload wordlists, global KV, fingerprint library, etc.
  - The `project` database: historical traffic (HTTPFlow), risks (Risk), port assets, domain assets, etc., which switch with the project.

> Source locations: engine entry `yaklang/common/yakgrpc/`; frontend gRPC stream consumption `yakit/app/renderer/src/main/src/hook/useHoldGRPCStream/`; frontend route definitions `yakit/app/renderer/src/main/src/routes/newRoute.tsx`.

## 2. The Three UI Modes

The Yakit Community Edition has three modes, distinguished by the shape of the left menu (defined by
`YakitModeEnum` in `yakit/app/renderer/src/main/src/routes/newRoute.tsx`):

| Mode | Menu shape | Best for | Fixed tabs |
|---|---|---|---|
| Security Expert | Left icon bar + "More" collapse on the right | Experienced penetration testers | MITM / Web Fuzzer / History |
| Classic | Collapsible tree menu on the left | Beginners / users used to traditional menus | Home / History |
| Scan | Collapsible tree menu on the left (trimmed) | Batch scanning only | - |

> Mode switching is in "System Settings"; after switching, the left menu and fixed tabs change accordingly.

## 3. Route Table of Core Functional Areas

Core pages extracted from the frontend `YakitRouteToPageInfo` and `RouteToPage` (grouped by function):

### 3.1 Penetration Testing

| Feature | Route key | UI purpose | Related skill |
|---|---|---|---|
| MITM interactive hijacking | `mitm-hijack` | Start the MITM proxy, view/modify/forward HTTP traffic in real time, load hot-patch hooks | [mitm-hotpatch](../mitm-hotpatch/SKILL.md) |
| Web Fuzzer | `httpFuzzer` | Single-tab packet debugging, supporting fuzztags, hot patching, sequential sending, data extraction | [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) |
| Websocket Fuzzer | `websocket-fuzzer` | WebSocket protocol packet sending and fuzzing | - |
| Codec | `codec` | Encode/decode tool with built-in base64/url/hex/hash etc. + custom codec plugins | [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md) |
| Data comparison | `dataCompare` | Compare differences between two pieces of data | - |
| Yak Runner | `yakScript` | Write/run yak scripts online; equivalent to an IDE | [yaklang-syntax](../yaklang-syntax/SKILL.md) |

### 3.2 Security Tools

| Feature | Route key | UI purpose | Related skill |
|---|---|---|---|
| Port/fingerprint scanning | `scan-port` | Port scanning + fingerprinting | - |
| Targeted vulnerability detection | `poc` | Batch detection based on PoC plugins | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |
| Weak credential detection | `brute` | Weak credential brute forcing | - |
| Cyberspace engine | `space-engine` | Cyberspace mapping engine search (Fofa/Hunter/Quake etc.) | - |
| Subdomain collection | `plugin-op`(built-in) | Invokes the "Subdomain Collection" plugin | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |
| Basic crawler | `plugin-op`(built-in) | Invokes the "Basic Crawler" plugin | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |
| Directory scanning | `plugin-op`(built-in) | Invokes the "Comprehensive Directory Scan and Brute Force" plugin | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |

### 3.3 Plugins

| Feature | Route key | UI purpose | Related skill |
|---|---|---|---|
| Plugin hub | `plugin-hub` | Online plugin store with one-click download and install | - |
| Batch execution | `batch-executor-page-ex` | Execute multiple plugins in a batch | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |
| Plugin management | `plugin-audit` | Manage installed plugins (enable/disable/edit/audit) | - |
| New plugin | `add-yakit-script` | Create a new plugin (yak/mitm/codec type) | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |

### 3.4 Reverse Connection

| Feature | Route key | UI purpose |
|---|---|---|
| DNSLog | `dnslog` | DNS reverse connection detection |
| ICMP-SizeLog | `icmp-sizelog` | ICMP output detection |
| TCP-PortLog | `tcp-portlog` | TCP port callback detection |
| Yso-Java Hack | `PayloadGenerater_New` | Java deserialization payload generation |
| Reverse connection server | `ReverseServer_New` | Unified reverse connection server management |
| Port listener | `shellReceiver` | Reverse shell listener |

### 3.5 Database (Project Data)

| Feature | Route key | UI purpose | Related skill |
|---|---|---|---|
| History | `db-http-request` | All historical traffic produced by MITM/Fuzzer | [yakit-data-extract-plugin](../yakit-data-extract-plugin/SKILL.md) |
| Traffic analyzer | `db-http-request-analysis` | Advanced analysis of historical traffic | - |
| Vulnerabilities and risks | `db-risks` | List of vulnerabilities/risks produced by scanning | - |
| Reports | `db-reports-results` | View scan reports | - |
| Ports | `db-ports` | Port asset list | - |
| Domains | `db-domains` | Domain asset list | - |
| Fingerprint library | `fingerprint-manage` | Web fingerprint rule management | - |
| CVE management | `cve` | CVE data lookup | - |
| Wordlist management | `payload-manager` | Payload wordlist management (linked with `db.SavePayload`) | [yaklang-database](../yaklang-database/SKILL.md) |
| Configuration management | `config-management` | Global configuration (proxy/Payload/hot-patch templates) | [global-hotpatch](../global-hotpatch/SKILL.md) |

### 3.6 AI Features

| Feature | Route key | UI purpose |
|---|---|---|
| AIAgent | `ai-agent` | AI conversation and automated tasks |
| Knowledge base | `ai-repository` | AI knowledge base management |
| Tool library | `ai-tool` | AI tool management |
| Skill library | `ai-forge` | AI skill (Forge) management |
| Memory store | `ai-memory` | AI memory store |

### 3.7 Code Audit

| Feature | Route key | UI purpose |
|---|---|---|
| Code scanning | `yakrunner-code-scan` | Scan code based on SyntaxFlow rules |
| Code audit | `yakrunner-audit-code` | Code audit |
| AI code audit | `irify-ai-code-audit` | AI-assisted code audit |
| Audited vulnerabilities | `yakrunner-audit-hole` | Vulnerabilities found by code audit |
| Rule management | `rule-management` | Custom audit rules |
| Project management | `yakrunner-project-manager` | Audit project management |
| Java decompilation | `yak-java-decompiler` | Java class file decompilation |

## 4. Engine Connection and Project Switching

### 4.1 Engine Connection

On first launch, the Yakit frontend needs to connect to the engine:

1. **Local engine**: choose the local engine on the frontend's "Engine Connection" page; the frontend starts the yaklang engine process automatically.
2. **Remote engine**: enter the remote engine's gRPC address (host:port); the frontend connects over gRPC.

> Engine start entry: `yaklang/common/yakgrpc/`; the gRPC service port is chosen automatically by the engine and announced to the frontend over IPC.
> Frontend gRPC client wrapper: `yakit/app/renderer/src/main/src/services/electronBridge.ts`.

### 4.2 Project Switching

Yakit's "project" concept maps to one independent `project` database:

- Switching projects = switching the project database, which isolates History/Risk/Port/Domain data accordingly.
- The `profile` database does not switch with the project (plugins, Payload wordlists, and global configuration are always shared).
- Project-level configuration stored via `db.SetProjectKey` / `db.GetProjectKey` in scripts also switches with the project.
  See [yaklang-database](../yaklang-database/SKILL.md) for details.

## 5. Fast Track for Beginners

```mermaid
flowchart TD
    A[Install Yakit + connect engine] --> B[MITM hijacking: configure proxy, browse traffic]
    B --> C[Web Fuzzer: replay/modify requests]
    C --> D[Codec: encode/decode/data transforms]
    D --> E[Plugin hub: download community plugins]
    E --> F[Write your own plugin: yak/mitm/codec]
    F --> G[Hot patching: modify traffic inline]
```

| Step | Operation | Corresponding area |
|---|---|---|
| 1. Connect engine | Start Yakit → connect local/remote engine | Engine Connection page |
| 2. MITM packet capture | Open MITM → set proxy → configure browser proxy → browse the target | MITM interactive hijacking |
| 3. Replay/modify | Right-click in History or MITM → send to Web Fuzzer | Web Fuzzer |
| 4. Encode/decode | Select data → right-click encode/decode, or open the Codec page | Codec |
| 5. Install plugins | Open the plugin hub → search → install | Plugin hub |
| 6. Write a plugin | New plugin → choose type (yak/mitm/codec) → write code → save | New plugin |
| 7. Hot patching | MITM configuration → paste code into the hot-patch window → enable | MITM hot patching |

## 6. Full Route Table (to each topic skill)

| Need | Go to skill |
|---|---|
| MITM proxy hijacking/modifying requests and responses | [mitm-hotpatch](../mitm-hotpatch/SKILL.md) |
| Web Fuzzer single-tab packet encryption/decryption/signing/retry | [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md) |
| Global hot patching (shared by MITM + Fuzzer) | [global-hotpatch](../global-hotpatch/SKILL.md) |
| Writing/reading Yaklang syntax | [yaklang-syntax](../yaklang-syntax/SKILL.md) |
| Data persistence and querying | [yaklang-database](../yaklang-database/SKILL.md) |
| Writing yak/mitm plugins with parameter forms | [yakit-native-plugin](../yakit-native-plugin/SKILL.md) |
| Writing right-click codec plugins | [yakit-rightclick-plugin](../yakit-rightclick-plugin/SKILL.md) |
| Extracting data from History to drive scanning | [yakit-data-extract-plugin](../yakit-data-extract-plugin/SKILL.md) |
| Verifying plugins/hot-patch scripts | [yaklang-toolchain](../yaklang-toolchain/SKILL.md) |
| How yak scripts interact with the Yakit UI | [yakit-ui-binding](../yakit-ui-binding/SKILL.md) |

## References

- Frontend route definitions: `yakit/app/renderer/src/main/src/routes/newRoute.tsx` (`YakitRouteToPageInfo` / `RouteToPage`)
- Frontend gRPC stream consumption: `yakit/app/renderer/src/main/src/hook/useHoldGRPCStream/useHoldGRPCStream.ts`
- Engine gRPC service: `yaklang/common/yakgrpc/`
- Script engine injection: `yaklang/common/yak/yaklib/yakit_client.go` (`SetEngineClient` overrides the `yakit` global variable)
- Mode enum: `yakit/app/renderer/src/main/src/store/softMode.ts` (`YakitModeEnum`)
