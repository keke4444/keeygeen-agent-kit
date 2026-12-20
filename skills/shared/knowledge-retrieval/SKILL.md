---
name: knowledge-retrieval
description: Pointer-first knowledge retrieval and verified write-back. Use when searching a local knowledge base, skill library, RAG index or past experience records, when a retrieved hint might contain old answers, or when saving a verified technique back into reusable knowledge.
---

# Knowledge Retrieval and Verified Write-Back

Apply this discipline whenever a task depends on prior knowledge (skill docs,
POC/EXP entries, method cards, past experience records or web imports).

## Core rules

1. **The knowledge base is a pointer system, not an answer book.**
   Search returns metadata, excerpts and source paths. Read the original
   source before relying on a claim. If the source cannot be read, mark the
   hit unverified.
2. **Read only inside declared knowledge roots.** Never turn a retrieval path
   into arbitrary file access.
3. **Merge layers explicitly.** Keep shared skill index hits, verified
   experience records, current workspace evidence and method cards distinct;
   label each hit with its layer and source path, deduplicate and rank by
   relevance to the current task before packing a bounded excerpt into
   context.
4. **Strip historical answers at the retrieval exit.** Remove answer-bearing
   fields (`flag`, `final_flag`, `answer`, `secret`, `solution`,
   `correct_answer`, ...) and answer-shaped substrings from records, cards
   and workspace hits before any of them is serialized into a prompt.
   Never let a retrieved old answer become the current conclusion.
5. **Hits are hints, not evidence.** A RAG hit, method card or tool output
   proposes a hypothesis. Evidence must come from the current target or task
   and be recorded with a reproducible reference.
6. **Write back only verified outcomes.** Save a reusable technique only
   after verification (accepted receipt or reproduced evidence). Record
   failed attempts as negative evidence, not as procedure.
7. **Sanitize before saving.** Remove flags/answers, credentials, session
   tokens, internal hostnames, private paths and target-specific identifiers.
   Keep the generic pattern, conditions, tool sequence and source links.
8. **Gate method cards by relevance.** Cap cards per category and rank by
   lexical overlap with the current task statement and evidence tokens. If no
   card is relevant, skip replay instead of forcing a category match.
9. **Bound the budget.** Inject top-k relevant snippets (for example up to
   2000 characters per selected skill) instead of whole libraries.

## Workflow

1. **Search first.** Query the local knowledge base (`poc_search` in
   keeygeen-workbench; returns metadata pointers only) with CVE, component, version
   or technique keywords.
2. **Open the source.** Use `poc_get` or read the referenced skill/reference
   file. Verify the hit still matches the current target version and
   conditions.
3. **Check for answer contamination.** If the hit contains old answers,
   strip them before use and rely only on the reusable pattern.
4. **Apply and observe.** Run the adapted technique against the current
   target/task and capture raw output, hashes and request/response references.
5. **Verify.** Separate candidate from verified; require an accepted receipt
   or reproduced evidence before claiming success. Use the
   `verification-ledger` skill when the task has a submission or flag-like
   answer.
6. **Write back.** After verification, store a generic sanitized entry
   (`poc_add` / `poc_update` with verified status) or update a skill note.
   Strip engagement- and target-specific details.
7. **Log reuse.** Note where an entry was reused and whether it worked so
   rankings and future decisions reflect actual outcomes.

## Internet intake

- Search with a primary engine, fall back to a second engine; treat snippets
  as pointers and open the original page.
- Fetch directly; on failure or short content retry via a text reader proxy.
- Summarize/extract before storing and keep the source URL.
- Imported knowledge goes through the same answer stripping, validation and
  review rules; it is not trusted more because it came from the web.
- Never commit fetched private data, credentials, raw challenge answers or
  large copied documents.

## Completion checklist

- [ ] Every relied-upon hit was opened at its source path.
- [ ] Historical answers were stripped before prompt injection.
- [ ] Conclusion is backed by current-task evidence, not by a retrieved hit.
- [ ] Anything written back is verified, sanitized and free of raw answers.
- [ ] Index files, raw records, challenge data and caches are not staged for
      Git.

See `KNOWLEDGE_METHODS.md` for the full design rationale.
