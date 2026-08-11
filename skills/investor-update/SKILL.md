---
name: investor-update
description: Write a tight investor-update paragraph from computed SaaS metrics. Use this whenever the user asks for an "investor update", "update for our investors/board", "fundraising metrics blurb", or a growth/runway summary for stakeholders. Every figure MUST be quoted verbatim from this skill's `compute_metrics` tool — never compute or estimate numbers.
---

# Investor update

This skill turns the computed metric set into a concise, confident investor-update paragraph focused on the numbers investors care about: growth, NRR, runway, and the Rule of 40. The **figures** come from the `metrics` MCP server; you write the narrative.

> Not financial advice — this is a formatting aid over exact numbers.

## Workflow

1. **Get the metrics.** Reuse a recent `compute_metrics` result if available; otherwise compute it (see the `metrics-report` skill for CSV vs aggregated mode). Optionally pull the previous `get_snapshot` for growth deltas.

2. **Select the investor-relevant figures.** Typically: MRR/ARR and growth rate, NRR, net new MRR, runway (months), burn, and Rule of 40. Only use metrics actually present in the result.

3. **Write 1–2 tight paragraphs.** Lead with headline growth (ARR + growth%), then retention (NRR), then efficiency (Rule of 40) and cash position (runway/burn). Quote each number exactly as returned.

4. **Handle gaps honestly.** If a metric the user expects is absent (in `warnings`), either omit it or state that the input was missing — never fabricate a figure or a trend.

## Rules

- Numbers verbatim from the tool; no recomputation, rounding changes, or invented deltas.
- A growth or trend claim requires two real data points (e.g. two snapshots) — otherwise don't assert a trend.
- Keep it crisp and factual; investors read many of these.
