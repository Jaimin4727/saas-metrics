---
name: churn-analysis
description: Produce a churn and retention deep-dive from SaaS data. Use this whenever the user asks about "churn", "retention", "why are we losing customers", "logo vs revenue churn", "NRR/GRR", or a cohort/retention analysis. All churn and retention figures MUST come from this skill's `compute_metrics` tool — never estimate them.
---

# Churn & retention deep-dive

This skill focuses the analysis on retention: logo vs revenue churn, gross vs net, and NRR/GRR. The **figures** come from the `metrics` MCP server; you explain drivers qualitatively while quoting every number exactly.

> Not financial advice.

## Workflow

1. **Compute the metrics** (reuse a recent `compute_metrics` result or run one — see `metrics-report` for input modes). The retention-relevant outputs are `logoChurnMonthly`/`Annualized`, `grossRevenueChurnMonthly`/`Annualized`, `netRevenueChurn`, `nrr`, and `grr`.

2. **Contrast the churn types.** Explain the story the numbers tell:
   - **Logo vs revenue churn** — losing many small accounts vs a few large ones.
   - **Gross vs net** — whether expansion is offsetting losses (net churn ≤ 0 is excellent).
   - **NRR vs GRR** — the gap is expansion revenue.
   Quote each `value` verbatim and use `explain_metric` for consistent definitions.

3. **Cohorts if the data allows.** If the CSV had `signup_date`/`churn_date`, you may describe cohort patterns qualitatively — but only compute figures the tool returned; do not derive new cohort percentages by hand.

4. **Drivers are qualitative.** You may hypothesize *why* churn looks the way it does, clearly labeled as interpretation — but never present an invented number as a measured one.

5. **Report omissions.** If NRR/GRR/net churn are absent (movement inputs missing), say so from `warnings` rather than approximating.

## Rules

- Every churn/retention figure is quoted exactly from the tool.
- Distinguish measured values from qualitative interpretation explicitly.
- Annualized figures come from the tool's annualized outputs, not your own compounding.
