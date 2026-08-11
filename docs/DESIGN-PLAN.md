# SaaS Metrics — Design & Implementation Plan

## 1. Objective

Build a standalone, publishable Claude Code plugin that computes standard SaaS metrics from a CSV export or supplied totals and turns them into role-tuned outputs (board report, investor update, churn deep-dive, unit-economics readout). The math must be exact and auditable; the narrative is prompt-only. The plugin clones `academic-assistant`'s architecture and shares no code with it. **Not financial advice.**

## 2. Key design decisions

- **D1 — Deterministic server, prompt-only skills.** The server does CSV parsing, metric formulas, a metric reference, and snapshot persistence. Skills quote figures verbatim and never compute.
- **D2 — Two input modes.** `{ mode: "aggregated", numbers }` for totals; `{ mode: "csv", csvText, mapping, numbers? }` to derive revenue/customers from rows. The host passes CSV *text* — the server never reads files or the network.
- **D3 — Degrade, never invent.** Every formula returns via a `warnings[]`/omission path: missing gross margin → LTV omitted; zero starting MRR → churn omitted. No NaN/Infinity/invented number ever leaves the server.
- **D4 — Auditable metrics.** Each metric carries `{ value, formula, inputs }` so any number can be re-derived by hand.
- **D5 — Hexagonal boundaries + zod at the edge + typed errors + `guarded`.** As in the reference; the server never crashes on bad input.
- **D6 — Allowlisted storage keys + hex-encoded periods.** The on-disk allowlist is never loosened; a period label (which may contain `.`/`_`) is validated then hex-encoded to a `snapshot-<hex>` key — collision-proof and free of the `:`/`__` escaping FileStorage reserves.
- **D7 — Defensive CSV parsing.** A bounded RFC-4180 state machine, never a naive `split`; row/column/cell/byte caps; column mapping is a `.strict()` allowlist; rows built with `Object.create(null)`.
- **D8 — Single bundled, dependency-free `.cjs`.** esbuild → `dist/index.cjs`; deps `@modelcontextprotocol/sdk` + `zod` only; `dist/` committed.

## 3. Architecture

```
server/src/
  index.ts                 composition root
  adapters/mcp.server.ts   tool registration + zod validation + guarded/ok/fail
  core/
    csv.service.ts         parseCsv / analyzeCsv / mapRows
    metrics.service.ts     computeMetrics (formulas, guards, audit trail)
    explain.service.ts     explainMetric (reference table)
    snapshot.service.ts    save/list/get/delete (hex period keys)
  ports/storage.ts         Storage + FileStorage + MemoryStorage
  types.ts   errors.ts
```

Data flow: **host reads CSV → `analyze_csv` → confirm mapping → `compute_metrics` → (optional) `save_snapshot`**, results reused across all four skills.

## 4. Metric formulas (implemented in `metrics.service.ts`)

| Metric | Formula |
|--------|---------|
| MRR / ARR | MRR = Σ active MRR; ARR = MRR × 12 |
| Net new MRR | new + expansion + reactivation − contraction − churned |
| Logo churn | customers lost / customers at start (+ annualized = 1 − (1 − m)¹²) |
| Gross revenue churn | churned MRR / starting MRR (+ annualized) |
| Net revenue churn | (churned + contraction − expansion) / starting MRR |
| NRR | (starting + expansion − contraction − churned) / starting |
| GRR | (starting − contraction − churned) / starting |
| CAC | S&M spend / new customers |
| CAC payback | CAC / (ARPA × gross margin) |
| LTV | (ARPA × gross margin) / revenue churn rate |
| LTV:CAC | LTV / CAC (flag < 3) |
| Runway | cash / net monthly burn |
| Quick ratio | (new + expansion) / (contraction + churned) |
| Rule of 40 | growth% + profit margin% |

Every division is guarded; a metric with a missing required input or zero denominator is omitted with a warning.

## 5. Implementation phases

| Phase | Deliverable | Acceptance |
|-------|-------------|-----------|
| 0 | Scaffold | tree matches layout |
| 1 | `types`, `errors`, `storage`, `csv`/`metrics`/`explain`/`snapshot` | `tsc --noEmit` clean |
| 2 | adapter + index | `tsc` clean |
| 3 | smoke test w/ hand-computed fixtures | `SMOKE TEST PASSED` |
| 4 | shell + 4 skills | `claude plugin validate .` passes |
| 5 | docs + README | accurate worked example |
| 6 | §S items + `SECURITY-AUDIT.md` + security tests | tests pass; `npm audit --omit=dev` clean |
| 7 | publish artifacts (LICENSE, marketplace, CI) | CI green |

## 6. Tool contracts

- `analyze_csv({ csvText })` → `{ columns[], suggestedMapping, rowCount, warnings[] }`.
- `compute_metrics(aggregated | csv)` → `{ metrics: Record<name, { value, formula, inputs }>, flags[], warnings[] }`.
- `explain_metric({ name })` → `{ name, formula, definition, healthyRange }`.
- `save_snapshot({ period, metrics })` → `{ period, savedAt }`; `list_snapshots` → `{ snapshots[] }`; `get_snapshot({ period })` → `StoredSnapshot`; `delete_snapshot({ period })` → `{ deleted }`.

## 7. Verification transcript

From `server/`: `npm install`, `npm run typecheck` (clean), `npm test` → `SMOKE TEST PASSED` then `SECURITY TEST PASSED`. The smoke test checks every metric against hand-computed values (MRR/ARR, movement, logo/gross/net churn, NRR/GRR, CAC/LTV/payback, runway, quick ratio, Rule of 40), the missing-gross-margin omission, both input modes, `analyze_csv` detection, `explain_metric`, invalid input → `isError`, and snapshot CRUD.
