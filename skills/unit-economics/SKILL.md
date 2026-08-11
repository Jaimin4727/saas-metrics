---
name: unit-economics
description: Produce a unit-economics readout (CAC, LTV, LTV:CAC, CAC payback) from SaaS data. Use this whenever the user asks about "unit economics", "CAC", "LTV", "LTV to CAC", "payback period", or whether acquisition is efficient/profitable. All figures and health flags MUST come from this skill's `compute_metrics` tool — never estimate them.
---

# Unit-economics readout

This skill presents acquisition efficiency: CAC, LTV, the LTV:CAC ratio, and CAC payback, with the tool's health flags. The **math** comes from the `metrics` MCP server; you interpret it.

> Not financial advice.

## Workflow

1. **Compute the metrics** (reuse a recent `compute_metrics` result or run one — see `metrics-report`). Unit-economics outputs: `cac`, `arpa`, `cacPaybackMonths`, `ltv`, `ltvCacRatio`. These require sales+marketing spend, new customers, ARPA, gross margin, and a revenue churn rate.

2. **Present the readout.** For each metric, quote `value` exactly and show its `formula`/`inputs` so the math is auditable. Then apply the tool's `flags`:
   - LTV:CAC ≥ 3 is healthy; < 3 is flagged.
   - CAC payback < 12 months is healthy; > 12 is flagged.

3. **Explain the levers.** Qualitatively note what would move each metric (e.g. lower CAC, higher gross margin, lower churn) — clearly as interpretation, not new numbers.

4. **Be explicit about missing inputs.** If `ltv` or `cacPaybackMonths` is omitted (commonly because gross margin wasn't provided), say so from `warnings`. **Never invent gross margin, churn, or LTV** to fill the gap — ask the user for the missing input instead.

## Rules

- Figures and flags verbatim from the tool; no hand-computed LTV or payback.
- If gross margin is missing, request it — do not assume a default.
- Distinguish measured values from qualitative commentary.
