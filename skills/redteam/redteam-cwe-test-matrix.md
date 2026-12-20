---
name: redteam-cwe-test-matrix
description: CWE weakness classes → hands-on test matrix: the identification signal, verification action and verdict evidence for each class, used to map scan results onto a concrete weakness and decide what to attack next
whenToUse: When an asset/fingerprint/scan result must be turned from "this many ports and pages" into "which weakness class to test first, and how to prove it"
role: assess
enabled: true
source: CWE KnowledgeBase (1041 entries)
---

# CWE weakness → test matrix

Purpose: converge the scanning surface into weakness hypotheses; for each class, state "which signal is worth testing → how to test → what counts as a result".

## Injection classes

| CWE | Weakness | Identification signal | Verification action | Verdict evidence |
|---|---|---|---|---|
| CWE-89 | SQL injection | parameters echo database errors; numeric-ID endpoints; sort/filter fields | single vs double quote differences, boolean and time-based blind comparison, ORDER BY column probing | a boolean condition produces a real response difference, or a time delay appears consistently as the condition holds; an error message alone does not count |
| CWE-78 | OS command injection | filename conversion, image processing, DNS lookups, backup/restore features | command separators (; | &&), confirm first with a side-effect-free command, then take id/whoami | command output lands in the response body; a delay alone is not confirmation |
| CWE-94/1336 | Code/template injection | user input reaches templates, expressions, script engines | arithmetic expression probe (e.g. ${7*7}), then harmless system-information reads | the expression is evaluated and the computed result is echoed |
| CWE-943 | NoSQL injection | JSON parameters concatenated straight into queries | pass an object instead of a string ($ne/$gt/$regex) | authentication bypassed, or the result set clearly widens |
| CWE-611 | XXE | endpoints accepting XML/SOAP/SVG/DOCX | external entities reading local files, starting with low-sensitivity files like /etc/hostname | file content appears in the response or an error |

## File and server-side request classes

| CWE | Weakness | Identification signal | Verification action | Verdict evidence |
|---|---|---|---|---|
| CWE-22 | Path traversal / arbitrary file read | filename, template name, language-pack, log-download parameters | ../ step by step, encoding bypass (%2e%2e%2f, ..%5c), absolute paths, truncation | real file fragments from the target machine, returned by this very request |
| CWE-434 | Arbitrary file upload | upload points, editors, import features | extension mutation, Content-Type tampering, double extension, .htaccess/config override | after upload it is parsed, or can be downloaded and executed |
| CWE-918 | SSRF | URL parameters, image fetching, webhooks, PDF rendering | loopback/internal segments first, then the cloud metadata address | the response differs for internal services, or metadata credentials are readable |
| CWE-601 | Open redirect | post-login redirects, share-redirect parameters | swap in an external domain and watch the 302 Location | the response header redirects to a domain you control |

## Authentication and authorization classes

| CWE | Weakness | Identification signal | Verification action | Verdict evidence |
|---|---|---|---|---|
| CWE-306 | Missing authentication | admin endpoints, actuator, swagger, direct /api access | request without Cookie/Token | real business data or functionality obtained unauthenticated |
| CWE-287 | Authentication bypass | login logic, CAPTCHA, JWT, SSO | empty password, logic short-circuit, JWT algorithm confusion/unsigned tokens | entering the system as an unexpected identity |
| CWE-639 | IDOR / broken access control | numeric IDs, order numbers, file IDs, tenant parameters | swap ID, tenant or role token and compare | reading another user's or a higher-privilege real object |
| CWE-798 | Hardcoded credentials | front-end JS, leaked config, source repository | extract the key and call the capability it protects | the credential actually works (login or call succeeds) |
| CWE-352 | CSRF | state-changing endpoints with no token | build a cross-site form and see whether it is accepted | the state change completes without a CSRF token |

## Deserialization and component classes

| CWE | Weakness | Identification signal | Verification action | Verdict evidence |
|---|---|---|---|---|
| CWE-502 | Insecure deserialization | Java serialization streams, ViewState, Python pickle, PHP unserialize | confirm egress reachability with a DNS/HTTP callback first, then bring the gadget | an outbound callback, or command-execution output |
| CWE-1333 | ReDoS | user-controllable regex, or long-string matching | measure response time at increasing lengths | time grows non-linearly with input |
| CWE-1104 | Known vulnerable component | version fingerprint, favicon, error page | compare the version against CVEs, then test the exploitation chain | an equivalent impact reproduced on this target; a version match alone does not count |

## Information disclosure classes (routinely underestimated; do them first — cheapest by far)

| CWE | Weakness | Identification signal | Verdict evidence |
|---|---|---|---|
| CWE-200 | Sensitive information exposure | error pages, debug pages, backup files, .git, swagger | source, config, internal addresses or credentials read directly |
| CWE-548 | Directory listing | a directory returns a file listing | the directory can be browsed and files downloaded |
| CWE-209 | Error-message leakage | detailed stack traces, SQL statements, paths | the error contains internal implementation detail |

## Working discipline

1. Do the cheapest with the hardest evidence first: unauthenticated endpoints, directory listings, error pages, backup files — then move to injection and deserialization.
2. Every hypothesis needs a control: baseline a normal request, change exactly one variable, then compare status, length, fields and semantics.
3. Errors, delays and version matches are only entry signals, not vulnerability conclusions; a conclusion lands on "what was read, which identity was entered".
