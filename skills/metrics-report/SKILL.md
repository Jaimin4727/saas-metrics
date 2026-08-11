---
name: metrics-report
description: Produce a board/CFO-ready SaaS metrics report from a CSV export or supplied totals. Use this whenever the user says "run our numbers", "SaaS metrics", "MRR/ARR/churn/CAC", "board metrics", "monthly metrics", or uploads a subscription/revenue CSV. All figures MUST come from this skill's deterministic `compute_metrics` tool — never calculate or estimate a metric yourself.
---

# SaaS metrics report

This skill computes the standard SaaS metric set and presents it as a clear report. The **math** is done by the `metrics` MCP server (each metric returns its formula and exact inputs); you organize and explain, quoting every number verbatim.

> This plugin computes and formats numbers only. It is **not financial advice.**

## Workflow

1. **If the user has a CSV**, read its text and call `analyze_csv` to get the detected columns and a suggested mapping. **Show the mapping to the user and confirm it** before computing — a wrong column mapping produces wrong metrics.

2. **Compute.** Call `compute_metrics`:
   - CSV mode: `{ mode: "csv", csvText, mapping, numbers? }` — put spend/cash/margin/movement totals that aren't in the CSV into `numbers`.
   - Aggregated mode: `{ mode: "aggregated", numbers }` when the user just has totals.

3. **Present the report.** Group the returned `metrics` into sections: **Revenue** (MRR, ARR, net new MRR), **Retention** (logo/gross/net churn, NRR, GRR), **Unit economics** (CAC, payback, LTV, LTV:CAC), **Cash** (runway, burn), **Efficiency** (quick ratio, Rule of 40). For each, quote `value` exactly and, when useful, show the `formula`.

4. **Surface warnings and flags.** Report every entry in `warnings` (e.g. a metric omitted for a missing input) and `flags` (health thresholds, e.g. LTV:CAC < 3). Never fill an omitted metric with a guess.

5. **Offer to save.** Ask whether to `save_snapshot({ period, metrics })`. If a prior snapshot exists (`list_snapshots` → `get_snapshot`), show period-over-period deltas — computed only from stored values.

## Rules

- Quote figures exactly as returned; do not round differently, recompute, or infer a missing metric.
- If a required input is missing, say so (from the warning) rather than estimating.
- Use `explain_metric` if the user asks what a metric means, so definitions stay consistent.
