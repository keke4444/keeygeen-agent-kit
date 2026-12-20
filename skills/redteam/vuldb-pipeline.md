---
name: vuldb-pipeline
description: >-
  CVE/ExploitDB data pipeline (yaklang/vuldb): pull NVD CVEs and ExploitDB entries into a local
  database and bulk-import them into the red-team knowledge base (poc_add / poc table) for
  poc_search to query. Use before hitting Ndays when a bulk build-up is wanted, or to fatten the
  knowledge base.
---

# vuldb-pipeline: CVE/ExploitDB → red-team knowledge base

**Source**: [yaklang/vuldb](https://github.com/yaklang/vuldb) (a Go crawler; local snapshot at `runs/yaklang-absorb/vuldb/`). Data sources: the full NVD CVE JSON plus ExploitDB (exploit-db.go fetcher).

## 1. Pull the database (the vuldb crawler)

```bash
# requires Go 1.20+ (if Go is missing here: apt install golang-go, or work from Kali)
git clone https://github.com/yaklang/vuldb && cd vuldb
go build -o vuldb .
./vuldb download-cve --help   # list flags: year range / output directory
./vuldb download-cve          # pull the NVD CVE JSON (the full set is heavy; go year by year)
```

ExploitDB offline mirror (lighter: git the data straight, no crawling):
```bash
git clone --depth 1 https://github.com/offensive-security/exploitdb.git
# files_exploits.csv is the full entry set (id/file/description/date/author/type/platform/port)
```

## 2. Import into the red-team knowledge base

Knowledge-base schema: `poc(code,title,kind,category,cve,component,severity,language,source,source_url,description,usage,content,verified,tags,...)`; the FTS5 full-text index is already built.

Python import template (row by row through `files_exploits.csv`, with `poc_add` semantics):

```python
import csv, sqlite3, os
KB = os.path.expanduser("~/.dsh/redteam/knowledge.db")   # use whatever path store.pocsDirOf() actually returns
con = sqlite3.connect(KB)
rows = list(csv.DictReader(open("exploitdb/files_exploits.csv", encoding="utf-8", errors="replace")))
for r in rows:
    con.execute("""INSERT INTO poc(code,title,kind,category,cve,component,severity,language,
        source,source_url,description,content,verified,tags,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,?,datetime('now'),datetime('now'))""",
        (f"edb-{r['id']}", r["description"][:200], "exp", "other", "", r.get("codes","").split(";")[0] or None,
         "high" if "webapps" in r["type"] else "medium", r.get("language") or None,
         "web", f"https://www.exploit-db.com/exploits/{r['id']}",
         r["description"], "", r["file"]))
con.commit()
print("imported", len(rows))
# note: the FTS5 index table poc_fts must be rebuilt too (see store-core.js #reindexPoc), or trigger a rebuild from the panel after importing
```

## 3. Rules of use

- Entries with `verified=0` (untested) are **leads for searching only**; after a hit, verify through the normal flow and write back `verified=1` — the knowledge base ranks verified first, so do not fire an unverified entry directly.
- For large volumes, import in batches by `component`/`cve`; `poc_search`'s FTS5 full text (title/id/component/body) picks them up automatically.
- Once RAG ships (LOCAL-CHANGES item 8), this pipeline's output feeds the RAG vector store instead; the `poc` table schema is the transitional contract.
