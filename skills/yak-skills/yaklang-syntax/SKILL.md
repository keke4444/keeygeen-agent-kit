---
name: yaklang-syntax
description: >-
  Yaklang DSL syntax cases. Use when the user needs to write or read Yaklang (.yak) code: variables and types, slices/maps, control flow, functions (func/arrow/closure/variadic/multiple return values), f-string templates, and the three error-handling tools (~ tilde / if err / defer recover). Includes a runnable syntax tour and an error-handling example.
---

# SKILL: Yaklang DSL syntax cases

> AI LOAD INSTRUCTION: Yaklang is a DSL designed for security research; the syntax is close to Go but more dynamic. This page gives runnable syntax cases plus several real pitfalls (see section 5). Both examples `examples/syntax-tour.yak` / `examples/error-handling.yak` pass `yak <file>` self-test. When writing Yaklang, refer here first rather than guessing at the syntax.

## 0. Related routes

- Entry point: [yak](../yak/SKILL.md)
- Database syntax: [yaklang-database](../yaklang-database/SKILL.md)
- Put the syntax to work (hot-patch hooks): [mitm-hotpatch](../mitm-hotpatch/SKILL.md) / [webfuzzer-hotpatch](../webfuzzer-hotpatch/SKILL.md)

## 1. Variables, types and collections

```yak
a = 10              // int, integer division truncates: 10/3 == 3
name = "yaklang"    // string
ok = true           // bool
pi = 3.14           // float

nums = [1, 2, 3]            // slice (dynamic array)
nums = append(nums, 4, 5)   // append can add several at once
sub = nums[1:3]            // slice expression -> [2, 3]

m = {"host": "a.com", "port": 443}  // map
v = m["port"]                        // read a value
exist = "host" in m                  // `in` tests whether the key exists
delete(m, "port")                    // delete a key
```

## 2. Control flow

```yak
for i := 0; i < 5; i++ { sum += i }   // classic three-clause for

for v in [10, 20, 30] { total += v }  // for-in: a single variable is the element value (recommended)

if score >= 90 {
    grade = "A"
} else if score >= 60 {
    grade = "B"
} else {
    grade = "C"
}
```

## 3. Functions (the core; hot patching depends entirely on them)

In Yaklang a function is a "value"; assigning a literal to a variable is the recommended style:

```yak
add = func(a, b) { return a + b }     // func literal
add = fn(a, b) { return a + b }       // fn / def are equivalent to func
func named(a, b) { return a + b }     // named function

twice = (x) => { return x * 2 }       // arrow function (the usual hot-patch hook style)

addsub = func(a, b) { return a + b, a - b }   // multiple return values
s, d = addsub(7, 3)                            // multiple assignment

makeCounter = func() {                 // closure: captures and keeps state
    n = 0
    return func() { n++; return n }
}

sumAll = func(args...) {               // variadic
    t = 0
    for v in args { t += v }
    return t
}
```

A hot-patch hook is exactly "a function assigned to an agreed variable name", for example:

```yak
beforeRequest = func(https, originReq, req) { return req }
hijackHTTPRequest = (isHttps, url, req, forward, drop) => { forward(req) }
```

Full runnable example: [examples/syntax-tour.yak](examples/syntax-tour.yak)

## 4. String templates and error handling

### f-string interpolation

```yak
line = f"user=${user} port=${port}"   // -> "user=admin port=8080"
msg = sprintf("%d-%s", 7, "x")        // -> "7-x"
```

### The three error-handling tools (important)

Yaklang library functions generally make the last return value an `error`. Three equivalent treatments:

```yak
// 1) check by hand (most explicit; lets you define the fallback)
ret, err = codec.DecodeBase64(s)
if err != nil { /* degrade or return */ }

// 2) die: panics only when err is non-nil
ret, err = codec.DecodeBase64(s)
die(err)

// 3) ~ tilde (WavyCall): panics automatically on error, tersest when "an error should end things"
ret = codec.DecodeBase64(s)~
```

Catch crashes with `defer + recover`:

```yak
defer func {
    e = recover()
    if e != nil { log.error("caught: %v", e) }
}
```

Full runnable example: [examples/error-handling.yak](examples/error-handling.yak)

## 5. Real pitfalls (read before writing Yaklang)

These were found by actually running the code; AI-written Yaklang trips over them constantly:

| Pitfall | Wrong | Right |
|---|---|---|
| Using `_` as the for-range placeholder makes the value undefined | `for _, v in slice { total += v }` | `for v in slice { ... }` (a single variable is the element value) or `for i, v in slice` with a real index name |
| An arrow function with an expression body is not parsed | `f = (x) => x * 2` | `f = (x) => { return x * 2 }` |
| `double` and friends may be built-in identifiers | `double = ...` raises a compile error | rename it, e.g. `twice` / `dbl` |
| The built-in random-bytes function is not called RandomBytes | `codec.RandomBytes(n)` | use `codec.Md5(sprintf("%d", time.Now().UnixNano()))` or build the bytes yourself |
| You want to return a value after recover, but panic already skipped the return | recovering in an outer defer and then `return result` (never executes) | put the crash-prone logic in an inner `run()`, recover inside it, and let the outer function return normally |

> When unsure about an API or syntax, inspect its methods in-script with `desc(object)`, or just try it with `go run common/yak/cmd/yak.go xxx.yak`. Take pride in checking the docs, be ashamed of guessing at an API.

## 6. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go skills/yaklang-syntax/examples/syntax-tour.yak
go run common/yak/cmd/yak.go skills/yaklang-syntax/examples/error-handling.yak
```

Each example must: pass every assert, log entirely in English, and print `... self test passed`.

## Reference sources

- yaklang-ai-training-materials/basic-syntax: cap3 variables and expressions / cap4 control flow / cap5 functions / cap6-2 error handling / cap6-5 fuzztag
- yaklang.github.io official syntax docs
