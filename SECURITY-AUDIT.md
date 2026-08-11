# Security Audit — saas-metrics

Threat model: **CSV text, column mappings, numeric inputs, and period labels are untrusted.** The server runs sandboxed — no network, no `child_process`, one env var, writes confined to `${CLAUDE_PLUGIN_DATA}/store`. Each item lists the control and the proving test in `server/test/security.mjs` (run via `npm test`).

| # | Item | Control (where) | Proving test |
|---|------|-----------------|--------------|
| 1 | **Input bounds / DoS caps** | `MAX_CSV_BYTES=5MB`, `MAX_ROWS=50000`, `MAX_COLUMNS=200`, `MAX_CELL_LEN=10000`, `MAX_MAGNITUDE=1e12`, snapshot payload cap (`server/src/types.ts`), enforced inline in `parseCsv` (`server/src/core/csv.service.ts`). | §S-1: a >5 MB CSV and a 50,001-row CSV both return `isError`. |
| 2 | **Storage-key safety** | On-disk allowlist `^[A-Za-z0-9:_-]{1,200}$` validated before any path (`server/src/ports/storage.ts`). Period labels validated by `PERIOD_RE` then **hex-encoded** to `snapshot-<hex>` (no `:`/`__`, collision-proof) (`server/src/core/snapshot.service.ts`). Allowlist never loosened. | §S-2: `../../etc`, `a/b`, `..`, `.`, `a b` periods rejected; `2026.07` vs `2026_07` isolated + round-trip; all files stay inside the data dir. |
| 3 | **Prototype-pollution resistance** | `ColumnMappingSchema.strict()` rejects unknown/`__proto__`/`constructor` keys; `mapRows` builds records with `Object.create(null)` and only allowlisted keys (`server/src/core/csv.service.ts`); snapshot payloads round-trip as inert JSON data. | §S-3: `{"__proto__":"id"}`, `{"evil":"id"}`, `{"constructor":"x"}` mappings rejected; a `__proto__` CSV header and a `__proto__` snapshot payload leave `Object.prototype` unpolluted. |
| 4 | **ReDoS resistance** | Header heuristics, status, and number regexes are anchored, single-quantifier, and run only against length-capped cells (`server/src/core/csv.service.ts`, `metrics.service.ts`). | Covered by the row-cap and cell-cap tests; no super-linear regex exists on the untrusted path. |
| 5 | **Untrusted text in output** | Output is JSON/Markdown only — the plugin never emits CSV/TSV — so spreadsheet formula-injection cannot occur from this server. A cell like `=cmd()` is treated as a non-numeric value and skipped, never executed. | §S-6 garbage-cell test confirms `=cmd()` is skipped, not evaluated. |
| 6 | **Numeric safety** | `safeDiv` returns `undefined` on a zero/non-finite denominator; `coerceNumber` and `.finite()`/range schemas reject NaN/Infinity/`1e309`/out-of-range; a metric is omitted with a warning rather than emitted non-finite (`server/src/core/metrics.service.ts`, `types.ts`). | §S-6: `grossMargin: 5` rejected; a CSV with `1e309`/`=cmd()`/`NaN` cells yields a finite MRR that excludes them, with a warning; zero-denominator fixtures omit the metric (smoke test) — never NaN/Infinity. |
| 7 | **Error hygiene** | `PluginError` messages carry only safe text; no FS path or stack trace; diagnostics to stderr only (`server/src/errors.ts`, `index.ts`). | §S-7: the corrupt-read error contains neither the data-dir path, `/private/`, nor a stack frame. |
| 8 | **Robust storage reads** | `FileStorage.get` caps value size and maps corrupt JSON to `STORAGE_ERROR`; `listSnapshots` skips an unreadable entry (`server/src/ports/storage.ts`, `snapshot.service.ts`). | §S-8: a hand-corrupted file makes `get_snapshot` return `STORAGE_ERROR` while `list_snapshots` still succeeds. |
| 9 | **Supply chain** | Two runtime deps — `@modelcontextprotocol/sdk`, `zod`; build tooling is dev-only and bundled away. | `npm audit --omit=dev --audit-level=high` → 0 vulnerabilities. |
| 10 | **Least surface** | No `fetch`/`http`, `child_process`, or `eval`; one env var (`SAAS_METRICS_DATA_DIR`); writes confined to the data dir. | `grep -nE "child_process|fetch\(|eval\(|from ['\"]http" server/dist/index.cjs` → no hits. |

## Running the audit

```bash
cd server
npm test                                 # smoke + security (both print PASSED)
npm audit --omit=dev --audit-level=high  # 0 vulnerabilities
grep -nE "child_process|fetch\(|\beval\(|from ['\"]http" dist/index.cjs   # no hits
```

## Residual notes

- CSV mode trusts the confirmed column mapping; a wrong mapping produces wrong (but bounded, finite) metrics — the skill confirms the mapping with the user first.
- The plugin is **not financial advice**; it formats numbers and must not be relied on for decisions without review.
- If any consumer re-exports metric output to CSV, it must apply the spreadsheet formula-injection guard (prefix cells starting with `= + - @`); this server itself never emits CSV.
