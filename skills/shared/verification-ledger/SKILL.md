---
name: verification-ledger
description: Candidate validation, verification states and review closure. Use when a task produces a candidate answer, flag, finding or result that must be confirmed before being reported, submitted or written to reusable knowledge.
---

# Verification Ledger and Review Closure

Use this skill to keep execution, knowledge and conclusion states separate,
validate candidates, and require evidence before anything is marked verified.

## State model

| Layer | Values | Meaning |
|---|---|---|
| Execution | completed / failed / timeout | Timeout is an unknown result, not proof of failure |
| Knowledge | unknown / suspected / observed / confirmed / refuted | What the current evidence supports |
| Conclusion | `no_candidate` / `has_candidate` / `verified` | Whether an answer is accepted |

- A candidate is not a final answer. It stays `has_candidate` until an
  accepted external receipt or reproduced check confirms it.
- `verified` requires a verification record: task identity, run id, candidate
  value, verifier/receipt, timestamp and attachment/artifact fingerprint.
- Keep candidates and verification records in a ledger; never overwrite
  history silently.

## Candidate validation

Before review or submission, reject or flag:

- empty or whitespace-only candidates;
- placeholders and template fragments (`{...}`, `<...>`, `TODO`, `unknown`);
- malformed tokens, illegal characters or control characters;
- literal escaped newlines or unbalanced wrappers;
- trivially low-entropy strings;
- candidates that do not match the declared format;
- OCR/vision-derived values from a low-confidence read (mark suspicious and
  require an independent second read).

Check candidates against tool output and raw evidence, not against model
confidence or a retrieved hint. A RAG hit, method card or old record is never
verification evidence.

## Review closure

1. **Collect evidence.** Attach the literal command/request, raw output,
   hashes and file pointers; use `artifact:`, `evidence:`, `negative:` and
   `platform:` lines from the result contract.
2. **Review against criteria.** Confirm the candidate satisfies acceptance
   criteria and that no contradictory observation is open.
3. **Record disposition.** Use `accept` only with reproducible evidence;
   otherwise keep it unverified or request `rework`. Missing evidence stays
   `accepted` (unverified), never `verified_success`.
4. **Handle stalled work.** Repeated identical failures and three-step stalls
   without new evidence should trigger a strategy change, not more retries.
5. **Write back only if verified.** Sanitize the reusable record before
   storing; strip historical answers and target-specific identifiers.

## keeygeen-workbench touchpoints

- Orchestration board: `orchestration/runtime.mjs` review / finalize gate;
  result states `verified_success`, `verified_negative`, `accepted`,
  `needs_rework`.
- Fact base: `data/evidence.mjs` evidence ledger and `data/knowledge.mjs`
  `verified` flag / verification note.
- Knowledge retrieval: pair with `skills/shared/knowledge-retrieval/SKILL.md`.

## Completion checklist

- [ ] Candidate passed format/placeholder/entropy validation.
- [ ] Evidence is current-task evidence with a reproducible reference.
- [ ] Conclusion state is explicit; no unverified result is called verified.
- [ ] Verification record is stored separately from the candidate.
- [ ] Only verified, sanitized results are written to reusable knowledge.

See `KNOWLEDGE_METHODS.md` for the full design rationale.
