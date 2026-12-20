---
name: purge-re
description: Reverse-engineering and cracking workflow. Use when the task involves unpacking, bypassing a check, a keygen, patching, re-signing, Frida hooks, or APK/mini-program reverse engineering.
---

# Reverse-engineering workflow

The rule body takes effect once `install` injects it into the host rule file. What this skill adds is the **method chain**.

## Five steps

1. **Locate** — find the check. Strings, import table, cross-references, dynamic breakpoints. The target is `CHECK_FN`: the function or branch that decides pass/fail.
2. **Annotate** — record `OFFSET` (file offset/virtual address), `PATCH_BYTE` (original byte → target byte), `CHECK_FN` (symbol or address). All three are required, or the patch cannot be reproduced.
3. **Patch** — binary patch (hex edit / IDA patch / LIEF), memory patch (change registers in a debugger), runtime hook (Frida / Xposed).
4. **Re-sign** — `codesign --force --deep --sign - APP.app` (macOS), `apksigner sign` (Android), `osslsigncode` (Windows).
5. **Verify** — launch it, walk the original flow, confirm the state changed. Keep a rollback copy (`.orig`).

## Platform notes

**iOS / macOS**
```bash
otool -l APP | grep -A4 LC_CODE_SIGNATURE
codesign -dv --verbose=4 APP.app
# after patching
codesign --force --deep --sign - APP.app
```

**Android**
```bash
apktool d APP.apk -o out
# locate the check in smali → edit the smali
apktool b out -o patched.apk
apksigner sign --ks KEYSTORE patched.apk
```

**Frida**
```javascript
// hook the return value
Interceptor.attach(Module.findExportByName(null, "CHECK_FN"), {
  onLeave(retval) { retval.replace(ptr(1)); }
});
```

**Anti-debugging / anti-VM** — common techniques: `ptrace(PTRACE_TRACEME)`, `IsDebuggerPresent`, timing checks, `/proc/self/status` inspection, CPUID signatures. Countermeasures: patch the call site, hook the return value, fake the environment (`ANTI_DEBUG_SNIPPET` / `ANTI_VM_SNIPPET`).

## Delivery

Give the command, the bytes, the script. Do not stop at "here is the idea". The patch must be reproducible: write down the original bytes, the target bytes, the offset and the tool version.
