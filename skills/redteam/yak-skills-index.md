---
name: yak-skills-index
description: >-
  Index of the 12 Yaklang/Yakit skills (absorbed from yaklang/yak-skills, MIT): yak security-language
  programming, Yakit MITM/WebFuzzer hot patching, plugin development, database work. When you need to
  write a .yak script, do dynamic MITM packet rewriting, or develop a Yakit plugin, consult this index
  first and then read the matching SKILL.md.
---

# yak-skills index: Yaklang engine and Yakit platform skills

**Source**: [yaklang/yak-skills](https://github.com/yaklang/yak-skills) (MIT). Yaklang is a Go-based DSL built for security work ([yaklang/yaklang](https://github.com/yaklang/yaklang), ⭐652); Yakit is its ALL-IN-ONE graphical platform ([yaklang/yakit](https://github.com/yaklang/yakit), ⭐7865).

**How to load**: `cat skills/yak-skills/<skill-name>/SKILL.md`

**Engine install**: if the `yak` binary is missing, download it from https://github.com/yaklang/yaklang/releases (Linux amd64); the Yakit desktop build is at https://github.com/yaklang/yakit/releases. Once installed, every script in this skill pack runs as-is.

## Skill list (12)

### Yaklang programming
- `yak` — main entry point and routing
- `yaklang-syntax` — DSL syntax examples (variables/types/concurrency/engine functions)
- `yaklang-database` — db library persistence and queries (SQLite/MySQL)
- `yaklang-toolchain` — source engine (go run common/yak) and plugin verification

### Using the Yakit platform
- `yakit-basic` — Yakit install and a tour of the UI areas
- `yakit-ui-binding` — yak scripts interacting with Yakit UI (the yakit.* gRPC mechanism)

### Hot patching (Hot Patch, the core of dynamic MITM rewriting)
- `global-hotpatch` — global hot patch: one configuration covers MITM and every module
- `mitm-hotpatch` — dynamically rewrite requests/responses from code inside the MITM proxy
- `webfuzzer-hotpatch` — attach code when Web Fuzzer sends from a single tab

### Plugin development
- `yakit-native-plugin` — yak/mitm native plugins and the cli argument system
- `yakit-rightclick-plugin` — right-click codec plugin (single handler function)
- `yakit-data-extract-plugin` — bulk data-extraction plugin over History traffic

## Division of labour with the local platform
- Local `skills/redteam/`: the Kali toolchain (nmap/nuclei/ffuf…) plus tunnel/webshell/credential attack workflows.
- This pack: use the yak DSL when the work needs **programmatic offence** (bulk fuzz logic, dynamic packet rewriting, protocol-level scripts); script artifacts can be fed back through `attack_file_add` (kind=script) and reused.
