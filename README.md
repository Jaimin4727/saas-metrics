# SaaS Metrics — Claude Code plugin

Compute the standard SaaS metric set — MRR/ARR, MRR movement, logo/gross/net churn, NRR/GRR, CAC, CAC payback, LTV, LTV:CAC, runway, burn, quick ratio, Rule of 40 — from a CSV export **or** supplied totals, and turn them into role-tuned write-ups. The **math is deterministic and auditable**: every metric carries its formula and exact inputs, and a metric whose inputs are missing is omitted with a warning, never invented.

> ⚠️ This plugin computes and formats numbers only. **It is not financial advice.**

## What's inside

- **A dependency-free MCP server** (`server/`) that does only deterministic work: a defensive RFC-4180 CSV parser, the metric formulas (each guarding division-by-zero and non-finite inputs), a canonical metric reference, and period-over-period snapshot history.
- **Four prompt-only skills** that quote the computed figures verbatim:
  - `metrics-report` — a board/CFO metrics report (runs `analyze_csv` → `compute_metrics`).
  - `investor-update` — a tight investor paragraph (growth, NRR, runway, Rule of 40).
  - `churn-analysis` — logo vs revenue churn, NRR/GRR deep-dive.
  - `unit-economics` — CAC, LTV, LTV:CAC, payback, with health flags.

## Design principles

- **The server never does the arithmetic in prose.** Skills quote `compute_metrics` output; they never compute or estimate a figure.
- **Never invent a value.** Missing gross margin → LTV omitted with a warning. Zero starting MRR → churn omitted with a warning. No NaN/Infinity ever leaves the server.
- **Deterministic, offline, sandboxed.** No network, no `child_process`, no file/shell access — the host passes CSV *text*; the server parses it.

## Install

```bash
claude --plugin-dir /path/to/saas-metrics
```

The plugin ships a pre-built, dependency-free bundle (`server/dist/index.cjs`) — no `npm install` at install time.

## Usage

- "Run our SaaS numbers from this CSV." → `metrics-report`
- "Write an investor update." → `investor-update`
- "Break down our churn." → `churn-analysis`
- "How are our unit economics?" → `unit-economics`

### Worked example

Upload `subscriptions.csv` and provide spend numbers. The `metrics-report` skill calls `analyze_csv` (which suggests a column mapping), confirms it with you, then calls `compute_metrics`:

```jsonc
// compute_metrics -> metrics (excerpt)
{
  "mrr":  { "value": 121000, "formula": "MRR = sum of active monthly recurring revenue", "inputs": { "mrr": 121000 } },
  "arr":  { "value": 1452000, "formula": "ARR = MRR × 12", "inputs": { "mrr": 121000 } },
  "nrr":  { "value": 1.0, "formula": "NRR = (starting + expansion − contraction − churned) / starting MRR", "inputs": { "startingMrr": 100000, "expansionMrr": 10000, "contractionMrr": 4000, "churnedMrr": 6000 } },
  "cac":  { "value": 2000, "formula": "CAC = sales+marketing spend / new customers acquired", "inputs": { "salesMarketingSpend": 80000, "newCustomers": 40 } },
  "ltvCacRatio": { "value": 1.333, "formula": "LTV:CAC = LTV / CAC", "inputs": { "ltv": 2666.67, "cac": 2000 } }
}
// flags: ["LTV:CAC ratio 1.33 is below the healthy threshold of 3.", "CAC payback 12.5 months exceeds the 12-month healthy threshold."]
```

Because every metric returns its `formula` and `inputs`, the whole report is auditable — you can re-derive any number by hand.

### Two input modes

1. **CSV mode** — `{ mode: "csv", csvText, mapping, numbers? }`: revenue/customers are derived from rows; put spend/cash/margin/movement totals not in the CSV into `numbers`.
2. **Aggregated mode** — `{ mode: "aggregated", numbers }`: when you already have the totals.

## Development

From `server/`:

```bash
npm install
npm run typecheck   # tsc --noEmit
npm run build       # esbuild -> dist/index.cjs
npm test            # build + smoke + security suites
```

Rebuild `dist/index.cjs` after any change to `server/src/**`.

## MCP tools reference

| Tool | Purpose |
|------|---------|
| `analyze_csv` | Parse CSV text → columns, suggested mapping, row count. |
| `compute_metrics` | Compute the metric set (CSV or aggregated mode) with formulas + warnings. |
| `explain_metric` | Canonical formula/definition/healthy range for a named metric. |
| `save_snapshot` | Persist a metric set under a period label. |
| `list_snapshots` | List saved snapshots. |
| `get_snapshot` | Fetch a snapshot by period. |
| `delete_snapshot` | Delete a snapshot by period. |

## Security model

- No network, no `child_process`, no `eval`; one env var (`SAAS_METRICS_DATA_DIR`); writes confined to `${CLAUDE_PLUGIN_DATA}/store`.
- The CSV parser is a bounded RFC-4180 state machine (row/column/cell/byte caps), not a naive `split`. Column mappings are an allowlist enforced by a `.strict()` zod schema, so unknown targets and `__proto__`/`constructor` are rejected; per-row records use `Object.create(null)`.
- Every formula guards division-by-zero and rejects non-finite inputs; a metric is omitted (with a warning) rather than emitted as NaN/Infinity.
- Period labels are validated then hex-encoded to the on-disk key allowlist. See [`SECURITY-AUDIT.md`](./SECURITY-AUDIT.md).

## Documentation

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — implementation walkthrough + security model.
- [`docs/DESIGN-PLAN.md`](./docs/DESIGN-PLAN.md) — objective, decisions, phased build plan.

## Limitations

- CSV mode derives revenue and customer counts from a **single snapshot**; MRR movement (new/expansion/contraction/reactivation) and therefore NRR/GRR/quick-ratio require period-over-period inputs supplied via `numbers`.
- The tool computes figures; interpreting them is the skills' (and your) job. **Not financial advice.**
- Snapshot listing sorts by period label string, not chronologically.

## Related plugins

Part of a family of deterministic-core Claude Code plugins that route facts through a sandboxed MCP server so numbers, IDs, and structure are never hallucinated:

- [**release-notes-writer**](../release-notes-writer) — commits → changelog / release notes.
- **saas-metrics** (this plugin) — CSV / totals → auditable SaaS metrics.
- [**prd-writer**](../prd-writer) — draft / validate / version PRDs.

## License

MIT
