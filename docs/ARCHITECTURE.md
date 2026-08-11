# Architecture — saas-metrics

A maintainer's walkthrough of the plugin as built, cited to `file:line`.

## 1. Executive summary

`saas-metrics` is a Claude Code plugin whose MCP server does only **deterministic** work: parsing CSV exports, computing SaaS metric formulas, serving a canonical metric reference, and persisting period snapshots. Four prompt-only skills turn the computed numbers into role-tuned prose, quoting figures verbatim. The server does the math so the model never hallucinates a metric; it holds no LLM logic, makes no network calls, and reads no files (the host passes CSV text).

## 2. Architecture overview

```
server/src/
  index.ts                 composition root — env → storage → services → stdio
  adapters/mcp.server.ts   the ONLY MCP-aware file; zod-validates at the boundary
  core/
    csv.service.ts         RFC-4180 CSV state machine + column detection + safe row mapping
    metrics.service.ts     pure metric formulas (the un-hallucinatable core)
    explain.service.ts     canonical metric reference table
    snapshot.service.ts    Storage-backed period history (hex-encoded keys)
  ports/storage.ts         Storage + FileStorage + MemoryStorage
  types.ts                 zod schemas, inferred types, MAX_* caps
  errors.ts                PluginError + code enum
```

`core/*` and `ports/storage.ts` import neither the MCP SDK nor `fs`. Only `adapters/mcp.server.ts` (`server/src/adapters/mcp.server.ts:1`) and `index.ts` (`server/src/index.ts:1`) are protocol/IO-aware.

## 3. Core services

- **`csv.service.ts`** — `parseCsv` (`server/src/core/csv.service.ts:26`) is a character-by-character RFC-4180 state machine handling quoted fields, escaped quotes (`""`), and embedded commas/newlines, with row/column/cell/byte caps enforced inline. `analyzeCsv` (`server/src/core/csv.service.ts:118`) suggests a column mapping from header-name heuristics. `mapRows` (`server/src/core/csv.service.ts:160`) builds per-row records with `Object.create(null)` and only allowlisted target keys — a malicious header cannot inject `__proto__`.
- **`metrics.service.ts`** — `computeMetrics` (`server/src/core/metrics.service.ts:98`) resolves inputs from either mode, then runs each formula through an `add` helper that only emits a metric when the value is finite. `safeDiv` (`server/src/core/metrics.service.ts:88`) returns `undefined` on a zero/non-finite denominator, so no metric is ever NaN/Infinity. `coerceNumber` (`server/src/core/metrics.service.ts:30`) rejects non-finite / over-magnitude CSV cells. Each emitted metric carries its `formula` and `inputs`.
- **`explain.service.ts`** — `explainMetric` (`server/src/core/explain.service.ts:98`) looks up a fixed reference table so definitions stay consistent.
- **`snapshot.service.ts`** — `SnapshotService` (`server/src/core/snapshot.service.ts:28`) persists snapshots; the period label is validated then **hex-encoded** into the on-disk key allowlist (`server/src/core/snapshot.service.ts:31`).

## 4. Initialization flow

`main()` (`server/src/index.ts:16`) reads `SAAS_METRICS_DATA_DIR` → `FileStorage` or `MemoryStorage`, builds `SnapshotService`, calls `buildServer` (`server/src/adapters/mcp.server.ts:49`), logs to **stderr** (`server/src/index.ts:22`), and connects stdio.

## 5. MCP tools

Seven tools registered in `buildServer` (`server/src/adapters/mcp.server.ts:49`), each wrapped by `guarded` (`server/src/adapters/mcp.server.ts:41`) so any throw becomes an `isError` result. `compute_metrics` advertises a permissive wire schema (`ComputeMetricsWireSchema`) but re-validates through the strict discriminated union `ComputeMetricsInputSchema.parse` in the handler.

| Tool | Core call |
|------|-----------|
| `analyze_csv` | `analyzeCsv` |
| `compute_metrics` | `computeMetrics` |
| `explain_metric` | `explainMetric` |
| `save_snapshot`/`list_snapshots`/`get_snapshot`/`delete_snapshot` | `SnapshotService` |

## 6. Sequence — "run our numbers"

1. `metrics-report` skill reads the uploaded CSV text → `analyze_csv` → proposes a mapping → user confirms.
2. `compute_metrics({ mode: "csv", csvText, mapping, numbers })` → `{ metrics, flags, warnings }`.
3. Skill presents the report; offers `save_snapshot(period, metrics)` → `${CLAUDE_PLUGIN_DATA}/store/snapshot-<hex>.json`.
4. `investor-update` / `churn-analysis` / `unit-economics` reuse the same result.

## 7. Security model

Threat model: **CSV text, mappings, numeric inputs, and period labels are untrusted.**

1. **Input caps (§S-1).** `MAX_CSV_BYTES=5MB`, `MAX_ROWS=50000`, `MAX_COLUMNS=200`, `MAX_CELL_LEN=10000`, `MAX_MAGNITUDE=1e12` (`server/src/types.ts`); enforced in the parser inline and in the schemas.
2. **Storage-key safety (§S-2).** On-disk allowlist `^[A-Za-z0-9:_-]{1,200}$` (`server/src/ports/storage.ts`); period labels are validated (`PERIOD_RE`) then hex-encoded to a `snapshot-<hex>` key with no `:`/`__`, sidestepping FileStorage's own escape and any collision (`server/src/core/snapshot.service.ts`).
3. **Prototype-pollution resistance (§S-3).** `ColumnMappingSchema.strict()` rejects unknown/`__proto__`/`constructor` mapping keys; `mapRows` uses `Object.create(null)` and only allowlisted keys; snapshot payloads are round-tripped through JSON as inert data.
4. **ReDoS resistance (§S-4).** Header heuristics and status/number regexes are anchored, single-quantifier, and run against length-capped cells.
5. **Injection-safe output (§S-5).** Output is JSON/Markdown only — no CSV export — so spreadsheet formula-injection does not apply; if a caller re-exports to CSV it must prefix cells starting with `= + - @`.
6. **Numeric safety (§S-6).** `safeDiv` guards every division; `coerceNumber` and `.finite()` schemas reject NaN/Infinity/`1e309`; a metric is omitted with a warning rather than emitted as a non-finite/invented number.
7. **Error hygiene (§S-7).** `PluginError` messages carry only safe text; diagnostics go to stderr only.
8. **Robust reads (§S-8).** `FileStorage.get` caps size and maps corrupt JSON to `STORAGE_ERROR`; `listSnapshots` skips an unreadable entry.
9. **Supply chain (§S-9).** Two runtime deps (`@modelcontextprotocol/sdk`, `zod`); `npm audit --omit=dev` clean.
10. **Least surface (§S-10).** No `fetch`/`http`/`child_process`/`eval`; one env var; writes confined to the data dir.

Each item has a proving test in `server/test/security.mjs` — see [`../SECURITY-AUDIT.md`](../SECURITY-AUDIT.md).

## 8. Configuration reference

| Variable | Set by | Purpose |
|----------|--------|---------|
| `SAAS_METRICS_DATA_DIR` | `.mcp.json` → `${CLAUDE_PLUGIN_DATA}/store` | Snapshot history root. Absent → in-memory. |

## 9. Known limitations

- CSV mode uses a single-snapshot model; movement metrics need supplied `numbers`.
- Snapshot listing sorts lexicographically by period label.
- The metric reference covers the implemented metrics; adding one is a table entry in `explain.service.ts` plus a formula in `metrics.service.ts`.
