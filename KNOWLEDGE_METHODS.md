# Knowledge Retrieval, Verification and Write-Back Methods

This document records the reusable knowledge-engineering methods extracted
from a sanitized study of the KeeYGeeN CTF agent and its shared RAG module.
It contains no challenge records, flags, credentials, model weights, index
files or container-specific paths. Use it as a design guide when building a
local knowledge base or when coordinating retrieval-heavy tasks with
keeygeen-workbench.

The short version:

- A knowledge base is a **pointer system**, not an answer book. Retrieval
  returns provenance and excerpts; the agent reads the source and verifies
  before concluding.
- Knowledge is **layered**: shared skill index, verified experience records,
  current workspace evidence and distilled method cards are retrieved
  separately and merged only after ranking.
- Historical answers are **stripped at one exit choke point**, not patched
  per caller.
- Only verified successes are written back; candidate, verified and rejected
  states never collapse into one boolean.
- Review, RAG hits, tool output and flag/candidate findings live on separate
  layers and are never treated as interchangeable evidence.

---

## 1. Architecture overview

```text
Layer 4  Method cards          distilled verified procedures, per category, capped
Layer 3  Verified experience   structured records from completed tasks (sanitized)
Layer 2  Shared skill index    FTS5 / keyword index over skill docs; pointers + excerpts
Layer 1  Workspace evidence    task files, logs, artifacts, current observations
            │
            ▼
      retrieve -> normalize -> strip historical answers -> rank -> pack
            │
            ▼
      agent context (bounded excerpts with source pointers)
            │
            ▼
      tools / workspace -> candidate -> validation -> verification ledger
            │                                   │
            │                                   └─ verified only ─► write back
            └─ unverified conclusions stay unverified, never written to reusable KB
```

Each layer has a distinct owner and failure mode. The shared index can return
stale or wrong pointers; experience records can leak old answers; workspace
text can be bait; method cards can be replayed on an unrelated task. The
defenses below address each failure separately.

---

## 2. Shared pointer index

The shared index is a local keyword index (SQLite FTS5 in the studied
implementation; plain JSON keyword scoring also works at small scale).

| Property | Rule |
|---|---|
| Storage | One local index built from declared skill/source roots; no embeddings or external service required |
| Chunking | Split long documents at roughly 2200 characters with 200-character overlap |
| Dedupe | Hash file content (SHA-256); keep one copy per source priority |
| Query | Split into terms of two or more characters, combine with OR, rank by BM25 or weighted keyword scoring |
| Hit shape | `path`, `title`, `source`, `category`, excerpt — **a pointer, not the answer** |
| Read path | A separate read operation restricted to the configured knowledge roots |
| Rebuild | If the index is missing or empty and source roots exist, rebuild from sources; source roots remain the source of truth |

Rules for callers:

1. Search first to locate candidates; then read the original file before
   relying on any claim.
2. Treat excerpts as search aids. If the excerpt and the original disagree,
   the original wins; if the original cannot be read, mark the hit unverified.
3. Restrict reads to the declared knowledge roots so a path expression cannot
   become arbitrary file access.
4. Keep the index, raw records and caches out of Git; commit only source docs
   and sanitized methods.

---

## 3. Layered retrieval and packing

A single index is not enough when the agent also has task-local evidence. The
studied agent merges four sources and ranks them before building the prompt:

1. **Shared skill index** — methodology docs, playbooks, references.
2. **Experience records** — structured summaries of earlier completed tasks
   (category, outcome type, successful and failed patterns, tool sequence,
   artifacts, metadata). Raw records can contain historical answers and must
   pass through answer stripping before use.
3. **Workspace clues** — current task files, logs and notes (also treated as
   untrusted text).
4. **Method cards** — short verified procedures selected by category and
   relevance tokens.

Packing rules:

- Deduplicate overlapping hits and keep source pointers.
- Bound result count and injected character budget; do not dump whole indexes
  or every skill into the prompt.
- Prefer relevance to the current task surface (tokens from the prompt,
  artifacts and observations) over recency alone.
- Label each hit with its layer and path so the agent can cite where a hint
  came from and open the source.

---

## 4. Historical-answer isolation

Experience records and method cards often originate from solved tasks and may
carry old answers. If those answers reach the prompt, the model can copy an
old value and present it as a new finding.

The defense is a **single choke point on the retrieval exit**:

- Strip answer-bearing fields from records, cards and workspace hits before
  they enter the prompt (for example keys such as `flag`, `final_flag`,
  `answer`, `secret`, `solution`, `correct_answer`).
- Also redact answer-shaped substrings found in body text (token patterns
  such as `prefix{...}` that match the current task's flag format).
- Apply stripping before any downstream serialization, not inside one caller;
  once a record is embedded in a JSON prompt the leak is already out.
- Never write answer fields into method cards; cards store pattern, tool
  sequence, summary and source references only.
- Keep this rule separate from evidence: a stripped hint can suggest a
  hypothesis, but it is not evidence.

---

## 5. Verification states and candidate validation

Keep three questions apart:

| Layer | Question | Values |
|---|---|---|
| Execution | Did the process/request finish? | completed / failed / timeout (timeout is unknown, not failure) |
| Knowledge | What do we know? | unknown / suspected / observed / confirmed / refuted |
| Conclusion | Is the answer accepted? | `no_candidate` / `has_candidate` / `verified` |

Only an **accepted external receipt** (for example, a platform submission
receipt or a reproduced check against the target) moves a candidate to
`verified`. Everything else remains `has_candidate` (or `no_candidate`), even
if it looks plausible.

Candidate validation before any review or submission should reject:

- empty or whitespace-only candidates;
- placeholders or template fragments (`{...}`, `<...>`, `TODO`, `unknown`);
- malformed tokens, illegal characters or control characters;
- literal escaped newlines or unbalanced wrappers;
- trivially low-entropy strings;
- candidates that do not match the declared format;
- OCR/vision-derived candidates from low-confidence reads (mark suspicious and
  require a second independent read before promotion).

Store candidates and verification receipts separately (a ledger), with the
challenge identity, run id, attachment fingerprint and timestamp so a later
run can audit how a conclusion was reached.

Mapping to keeygeen-workbench:

- `data/knowledge.mjs` entries carry a `verified` flag and verification note;
  treat `verified: false` as a candidate, not as a known-good technique.
- The orchestration review gate already keeps `accepted` separate from
  `verified_success` / `verified_negative`; keep evidence references and
  hashed artifacts attached.
- `skills/shared/verification-ledger/SKILL.md` turns this into an operational
  checklist.

---

## 6. Verified-only write-back and method cards

Learning is a write path and must be gated.

- Write back only after the task is verified (`verified` status and accepted
  evidence). Failed attempts may be recorded as negative evidence, not as
  reusable procedure.
- Before writing, re-validate the candidate and sanitize the record:
  remove flags/answers, credentials, session identifiers, internal hostnames,
  private paths and target-specific identifiers. Keep the generic pattern,
  tool sequence, conditions and source references.
- Experience record fields that work well: stable record id, task name,
  category, scope key, outcome type, concise summary, successful patterns,
  failed patterns, tool sequences, artifact references, metadata. Answer
  fields must never be part of the reusable record.
- **Method cards** distill a verified success into a short procedure: tool
  sequence, summary, references, relevance tokens. Cap the number per category
  (20 in the studied implementation), replacing the weakest/oldest card rather
  than growing without bound.
- **Relevance gate**: rank cards by lexical overlap with the current task
  statement and evidence tokens. When a strict match is required, skip replay
  if no card is relevant; category alone is too coarse and causes cross-task
  contamination.
- Reuse accounting: count uses, keep the last-used reference and prefer
  verified/high-reuse entries in search ranking.

Mapping to keeygeen-workbench:

- `poc_search` returns metadata pointers; `poc_get` retrieves the full body.
- `poc_add` / `poc_update` require category, source and verified status;
  strip engagement- and internal-network-specific details before saving.
- Use the shared `knowledge-retrieval` skill to enforce this discipline in
  agent sessions.

---

## 7. Review closure and shared blackboard

Retrieval and exploitation produce many observations; a shared blackboard
keeps them structured instead of flattening them into prose:

- item types such as `dispatch`, `step_output`, `confirmed_fact`,
  `flag_candidate`, `final_flag` and `rag_hit`, each with source, confidence
  and tags;
- final answers are only accepted after a review function checks format,
  placeholders, entropy and source-type risk;
- a hallucination review checks candidates against tool output and evidence,
  not against the model's confidence;
- repeated failures and stalls are recorded so the controller can change
  strategy instead of looping.

Mapping to keeygeen-workbench: the orchestration task board (`orchestration/`) and
fact base (`data/facts.mjs`, `data/evidence.mjs`) are the blackboard and
ledger. Use `verified_success` / `verified_negative` only with reproducible
evidence; otherwise stay `accepted`.

---

## 8. Autonomous escalation loop and thresholds

When a primary solver stalls, escalation should be bounded and behavior-driven:

- Each step emits exactly one structured action (`thought`, `action`, `tool`,
  `args`) — tool call, candidate, or stop — parsed and executed by a registry.
- Track consecutive failures per tool/action; inject a self-correction hint or
  block a repeated identical failure.
- Detect stalls with a short window (for example three steps with no new
  evidence) and trigger a different strategy instead of retrying.
- Compress step history into a bounded step memory so context does not grow
  without limit.
- Use explicit thresholds (for example at 30 / 50 / 70 / 100 steps: summarize
  and replan, inject a hint and retry, reroute to a collaborator, then force a
  review/takeover report) rather than implicit drift.
- Keep a watchdog for long silence/hangs and provide fallback suggestions
  when a required tool is missing.

This is a controller pattern, not a mandate to bundle a runtime here. Host
adapters keep their own child mechanisms; the thresholds and loop rules are
what transfer.

---

## 9. Skill prompt injection budget

Skill libraries are large; inject what is relevant:

- Scan skill roots for `SKILL.md`, parse YAML front matter (`name`,
  `description`), and index body text.
- Rank with weighted matches across name, description and content; return the
  top few skills.
- Inject a bounded excerpt (for example up to 2000 characters) of the selected
  skill instead of all skill bodies.
- Record which skill file was selected so routing decisions can be audited.

Mapping to keeygeen-workbench: `skills/` is the library; `skills/reverse/`,
`skills/ctf/`, `skills/pentest/`, `skills/ctf-sandbox/` and the other groups
are mounted by host adapters. Keep routing indexes (`skills/ctf/skill-routing-index/`,
`skills/reverse/INDEX.md`, `skills/reverse/MASTER-ROUTING.md`) as thin
pointers, not full playbooks.

---

## 10. Internet knowledge intake

External knowledge can enter a local knowledge base, but only through a
reviewed pipeline:

1. Search with a primary engine and fall back to a second engine on failure
   or empty results; treat search snippets as pointers.
2. Fetch a URL directly; on failure or short content, retry through a
   text-rendering reader proxy; keep the original URL and fetch status.
3. Summarize/extract a write-up or document before storage (LLM summary with a
   heuristic fallback when unavailable); preserve source links.
4. Import into local experience records under the same schema as local
   knowledge, with `source` and source URL recorded.
5. Apply the same answer stripping, candidate validation and review rules as
   local knowledge. Imported content does not bypass review.

Never commit fetched pages that contain private data, credentials, raw
challenge flags or copyrighted material beyond fair attribution; store local
notes and source links instead.

---

## 11. Mapping into keeygeen-workbench

| Method | keeygeen-workbench touchpoint |
|---|---|
| Pointer-first search then read | `poc_search` (metadata) then `poc_get` (full body) |
| Shared skill library as retrieval source | `skills/` groups mounted by host adapters; routing index skills |
| Answer isolation at retrieval exit | Enforced by the shared `knowledge-retrieval` skill and `poc_add`/`poc_update` sanitization rules |
| Verification states | `verified` flag in `data/knowledge.mjs`; `verified_success` / `verified_negative` / `accepted` in `orchestration/`; `skills/shared/verification-ledger/SKILL.md` |
| Verified-only write-back | `poc_add` / `poc_update --patch verified=true` after verified evidence; never add raw flags |
| Method cards | Store distilled patterns in `skills/` or fact-base notes, not raw task records; cap per category; gate by relevance |
| Shared blackboard / evidence ledger | `orchestration/store.mjs` board, `data/facts.mjs`, `data/evidence.mjs` |
| Bounded skill injection | Host adapters mount skill dirs; routing indexes keep summaries short |
| Internet intake | Use a fetch/search tool in the host; record source URL and verify claims against primary sources |

---

## 12. Adoption checklist

- [ ] Knowledge sources are declared roots; read operations cannot escape
      them.
- [ ] Search returns pointers/excerpts with paths; the agent opens the source
      before concluding.
- [ ] Historical answer fields and flag-shaped strings are stripped at one
      retrieval exit point.
- [ ] Candidate, verified and rejected states are explicit; only an accepted
      receipt flips to verified.
- [ ] Candidate validation rejects empty, placeholder, malformed, low-entropy
      and low-confidence OCR results.
- [ ] Write-back happens only for verified outcomes and records are sanitized
      of answers, credentials, hostnames and private paths.
- [ ] Method cards are capped, relevance-gated and free of answer fields.
- [ ] Prompt injection of skills is bounded and auditable.
- [ ] Imported web knowledge follows the same stripping and review path.
- [ ] Raw records, index files, challenge data, credentials and model weights
      stay out of Git.

See also: `CYBER_RESEARCH.md`, `ORCHESTRATION.md`,
`skills/shared/knowledge-retrieval/SKILL.md`,
`skills/shared/verification-ledger/SKILL.md`.
