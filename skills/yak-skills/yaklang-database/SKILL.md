---
name: yaklang-database
description: >-
  Yaklang database work (the db library). Use when a script or plugin needs to persist or query data: temporary SQLite tables and CRUD (db.OpenTempSqliteDatabase / db.ScanResult / Exec), key-value storage shared across scripts (db.SetKey/GetKey/DelKey/SetKeyWithTTL), unified brute-force dictionary management (db.SavePayload/YieldPayload), and project-level configuration (db.SetProjectKey/GetProjectKey).
---

# SKILL: Yaklang database work (the db library)

> AI LOAD INSTRUCTION: the `db` library is Yaklang's database core module, providing SQLite/MySQL connections, SQL queries, key-value storage and payload dictionary management. This page gives runnable examples plus several real API-shape conventions (see the pitfalls in section 4). Both examples pass `yak <file>` self-test. When writing database-related Yaklang, refer here first.

## 0. Related routes

- Entry point: [yak](../yak/SKILL.md)
- Basic syntax (error handling `~`, maps, for): [yaklang-syntax](../yaklang-syntax/SKILL.md)

## 1. Temporary SQLite: create table / CRUD / aggregation

Suits landing structured data temporarily inside a script (scan results, assets, intermediate tables) and using SQL for queries and statistics.

```yak
tempDB = db.OpenTempSqliteDatabase()~          // returns (gormDB, err); handle it with ~

// writes: tempDB.Exec(sql, args...).Error is a field (not a function, so ~ cannot be used)
err = tempDB.Exec("CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price INTEGER)").Error
assert err == nil, "create failed"
tempDB.Exec("INSERT INTO products (name, price) VALUES (?, ?)", "laptop", 8000)  // ? parameterization prevents injection

// reads: db.ScanResult returns []map, one map per row
rows = db.ScanResult(tempDB, "SELECT * FROM products WHERE price > ? ORDER BY price DESC", 100)~
for row in rows {
    log.info("%v -> %v", row["name"], row["price"])
}
```

Full example: [examples/sqlite-crud.yak](examples/sqlite-crud.yak)

## 2. Key-value storage (KV): state shared across scripts

Writes go to the Yakit profile database (persisted); suits sharing configuration and intermediate state between plugins/scripts.

```yak
db.SetKey("my-key", "my-value")          // write (calling again overwrites)
v = db.GetKey("my-key")                   // read; returns "" when absent
db.SetKeyWithTTL("tmp", "v", 60)          // with expiry (seconds)
db.DelKey("my-key")                        // delete

// project-level configuration (switches with the project), distinct from global KV
db.SetProjectKey("conf", json.dumps({"a":1}))
cfg = db.GetProjectKey("conf")
```

## 3. Payload dictionary management: hand brute-force dictionaries to Yakit

```yak
db.SavePayload("my-users", ["admin", "root", "guest"])~   // store into a dictionary group

for content in db.YieldPayload("my-users") {              // iterator; yields each content string
    log.info("payload: %s", content)
}

groups = db.GetAllPayloadGroupsName()                     // list every dictionary group name
db.DeletePayloadByGroup("my-users")                       // delete the whole group
```

Full example (KV + Payload, with cleanup): [examples/kv-and-payload.yak](examples/kv-and-payload.yak)

## 4. Real API-shape conventions (read before writing)

| Convention | Wrong | Right |
|---|---|---|
| `.Exec(...).Error` is a field, not a function | `tempDB.Exec(sql).Error~` | `err = tempDB.Exec(sql).Error; assert err == nil` |
| `db.OpenTempSqliteDatabase()` returns (db, err) | `tempDB = db.OpenTempSqliteDatabase()` | `tempDB = db.OpenTempSqliteDatabase()~` |
| `db.YieldPayload` yields content strings, not objects | `for p in db.YieldPayload(g) { p.Content }` | `for content in db.YieldPayload(g) { ... }` |
| `db.GetKey` returns an empty string when absent, not nil | `if db.GetKey(k) == nil` | `if db.GetKey(k) == ""` |
| KV / Payload writes persist | self-tests use fixed dirty data | use a unique key/group prefix and clean up at the end |

> When unsure about a method, inspect the available methods in-script with `desc(db)` or `desc(tempDB)`. Take pride in checking the docs, be ashamed of guessing at an API.

## 5. Common API cheat sheet

| Purpose | API |
|---|---|
| Open a temporary SQLite | `db.OpenTempSqliteDatabase()~` |
| Execute SQL (write) | `tempDB.Exec(sql, args...).Error` |
| Query returning []map | `db.ScanResult(tempDB, sql, args...)~` |
| Key-value read/write/delete | `db.SetKey` / `db.GetKey` / `db.DelKey` / `db.SetKeyWithTTL` |
| Project-level configuration | `db.SetProjectKey` / `db.GetProjectKey` |
| Payload dictionaries | `db.SavePayload` / `db.YieldPayload` / `db.GetAllPayloadGroupsName` / `db.DeletePayloadByGroup` |

## 6. Verification

```bash
cd /Users/v1ll4n/Projects/yaklang
go run common/yak/cmd/yak.go skills/yaklang-database/examples/sqlite-crud.yak
go run common/yak/cmd/yak.go skills/yaklang-database/examples/kv-and-payload.yak
```

Each example must: pass every assert, log entirely in English, and print `... self test passed`.

## Reference sources

- yaklang-ai-training-materials library-usage/db/db-practice.yak
- yaklang-ai-training-materials library-usage/yakit-db/yakit-db-practice.yak
- Library export: `common/yak/script_engine.go`
