import { PluginError } from "../errors.js";
import type { ExplainMetricInput, MetricExplanation } from "../types.js";

/**
 * Deterministic metric reference. A fixed table keeps explanations consistent
 * across sessions (the analog of a citation style guide) — the model never
 * paraphrases a formula differently twice.
 */

const REFERENCE: Record<string, Omit<MetricExplanation, "name">> = {
  mrr: {
    formula: "MRR = sum of active monthly recurring revenue",
    definition: "Monthly Recurring Revenue: the normalized, predictable subscription revenue for a month.",
    healthyRange: "Directional — track month-over-month growth rather than an absolute level.",
  },
  arr: {
    formula: "ARR = MRR × 12",
    definition: "Annual Recurring Revenue: MRR annualized.",
    healthyRange: "Directional — used for scale and growth-rate comparisons.",
  },
  netnewmrr: {
    formula: "Net new MRR = new + expansion + reactivation − contraction − churned",
    definition: "The net change in MRR over the period from all movement components.",
    healthyRange: "Positive and growing; negative net new MRR signals contraction.",
  },
  logochurn: {
    formula: "Logo churn = customers lost / customers at start",
    definition: "The share of customers (logos) lost during the period.",
    healthyRange: "SMB < 3–5%/mo; enterprise < 1%/mo (lower is better).",
  },
  grossrevenuechurn: {
    formula: "Gross revenue churn = churned MRR / starting MRR",
    definition: "Revenue lost to cancellations, ignoring expansion.",
    healthyRange: "< 1%/mo (< ~10–15%/yr) is considered healthy.",
  },
  netrevenuechurn: {
    formula: "Net revenue churn = (churned + contraction − expansion) / starting MRR",
    definition: "Revenue churn after offsetting with expansion; can be negative (net expansion).",
    healthyRange: "≤ 0 (negative net churn) is best-in-class.",
  },
  nrr: {
    formula: "NRR = (starting + expansion − contraction − churned) / starting MRR",
    definition: "Net Revenue Retention: revenue retained from existing customers including expansion.",
    healthyRange: "> 100% is good; > 120% is best-in-class.",
  },
  grr: {
    formula: "GRR = (starting − contraction − churned) / starting MRR",
    definition: "Gross Revenue Retention: retention excluding expansion (≤ 100%).",
    healthyRange: "> 90% (SMB) to > 95% (enterprise).",
  },
  cac: {
    formula: "CAC = sales+marketing spend / new customers acquired",
    definition: "Customer Acquisition Cost: fully-loaded cost to acquire one customer.",
    healthyRange: "Judged relative to LTV and payback, not in isolation.",
  },
  cacpayback: {
    formula: "CAC payback (months) = CAC / (ARPA × gross margin)",
    definition: "Months of gross-margin revenue needed to recover CAC.",
    healthyRange: "< 12 months is healthy; < 6 is excellent.",
  },
  ltv: {
    formula: "LTV = (ARPA × gross margin) / revenue churn rate",
    definition: "Lifetime Value: gross-margin revenue expected from a customer over their lifetime.",
    healthyRange: "Evaluated via the LTV:CAC ratio.",
  },
  ltvcac: {
    formula: "LTV:CAC = LTV / CAC",
    definition: "Return on acquisition spend.",
    healthyRange: "≥ 3 is healthy; < 3 signals inefficient acquisition.",
  },
  runway: {
    formula: "Runway (months) = cash / net monthly burn",
    definition: "Months until cash runs out at the current burn rate.",
    healthyRange: "> 18 months is comfortable; < 6 is critical.",
  },
  quickratio: {
    formula: "Quick ratio = (new + expansion) / (contraction + churned)",
    definition: "Growth efficiency: MRR gained per MRR lost.",
    healthyRange: "> 4 is strong.",
  },
  ruleof40: {
    formula: "Rule of 40 = growth% + profit margin%",
    definition: "Balance of growth and profitability.",
    healthyRange: "≥ 40 is healthy.",
  },
};

/** Normalize a metric name to a reference key (strip case/spaces/underscores). */
function normalize(name: string): string {
  return name.toLowerCase().replace(/[\s_:-]/g, "").replace(/(monthly|annualized|months|ratio|rate)$/g, "");
}

export function explainMetric(input: ExplainMetricInput): MetricExplanation {
  const key = normalize(input.name);
  const entry = REFERENCE[key];
  if (!entry) {
    throw new PluginError(
      "NOT_FOUND",
      `No reference for metric "${input.name}". Known: ${Object.keys(REFERENCE).join(", ")}.`,
    );
  }
  return { name: input.name, ...entry };
}
