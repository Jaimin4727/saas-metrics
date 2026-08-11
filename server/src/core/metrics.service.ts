import { parseCsv, mapRows } from "./csv.service.js";
import {
  MAX_MAGNITUDE,
  type AggregatedNumbers,
  type ComputeMetricsInput,
  type ComputeMetricsResult,
  type Metric,
  type MappingTarget,
} from "../types.js";

/**
 * Pure SaaS metric formulas — the un-hallucinatable core. Every formula guards
 * division-by-zero and non-finite inputs; a metric whose required inputs are
 * missing (or whose denominator is zero) is OMITTED with a warning rather than
 * emitted as NaN/Infinity or an invented number (§S item 6). Each emitted
 * metric carries the exact inputs used and its formula string, so the math is
 * auditable downstream.
 */

/** Coerce a raw CSV cell to a finite, magnitude-bounded number, or undefined. */
function coerceNumber(raw: string): number | undefined {
  if (raw === "") return undefined;
  // Strip common currency/thousands formatting before parsing.
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (cleaned === "" || /[^0-9eE.+-]/.test(cleaned)) return undefined;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || Math.abs(n) > MAX_MAGNITUDE) return undefined;
  return n;
}

const CHURNED_STATUS = /^(churn(ed)?|cancel(l)?ed|inactive|closed|lost)$/i;

/** Derive aggregate totals from mapped subscription rows (snapshot model). */
function deriveFromRows(
  records: Array<Record<MappingTarget, string>>,
  warnings: string[],
): AggregatedNumbers {
  let mrr = 0;
  let churnedMrr = 0;
  let activeCustomers = 0;
  let churnedCustomers = 0;
  let badCells = 0;

  for (const rec of records) {
    const revenueRaw = rec.mrr !== undefined && rec.mrr !== "" ? rec.mrr : rec.amount;
    const revenue = revenueRaw !== undefined ? coerceNumber(revenueRaw) : undefined;
    if (revenueRaw !== undefined && revenueRaw !== "" && revenue === undefined) badCells++;

    const churned =
      (rec.churn_date !== undefined && rec.churn_date !== "") ||
      (rec.status !== undefined && CHURNED_STATUS.test(rec.status));

    if (churned) {
      churnedCustomers++;
      if (revenue !== undefined) churnedMrr += revenue;
    } else {
      activeCustomers++;
      if (revenue !== undefined) mrr += revenue;
    }
  }

  if (badCells > 0) {
    warnings.push(`${badCells} row(s) had a non-numeric revenue cell and were skipped for MRR.`);
  }
  warnings.push(
    "MRR/customer counts derived from a single snapshot; expansion/contraction/reactivation " +
      "need period-over-period inputs — supply them via `numbers` for NRR and quick ratio.",
  );

  const derived: AggregatedNumbers = {
    mrr,
    startingMrr: mrr + churnedMrr,
    churnedMrr,
    customersAtStart: activeCustomers + churnedCustomers,
    customersLost: churnedCustomers,
  };
  if (activeCustomers > 0) derived.arpa = mrr / activeCustomers;
  return derived;
}

/** b !== 0 and finite -> a/b, else undefined (never NaN/Infinity). */
function safeDiv(a: number, b: number): number | undefined {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return undefined;
  const r = a / b;
  return Number.isFinite(r) ? r : undefined;
}

function annualizeChurn(monthly: number): number {
  return 1 - Math.pow(1 - monthly, 12);
}

export function computeMetrics(input: ComputeMetricsInput): ComputeMetricsResult {
  const warnings: string[] = [];
  const flags: string[] = [];

  // Resolve the numeric inputs from whichever mode was used.
  let n: AggregatedNumbers;
  if (input.mode === "csv") {
    const { header, rows } = parseCsv(input.csvText);
    const records = mapRows(header, rows, input.mapping);
    const derived = deriveFromRows(records, warnings);
    // Explicit supplemental numbers (spend/cash/margin/movement) take precedence.
    n = { ...derived, ...(input.numbers ?? {}) };
  } else {
    n = input.numbers;
  }

  const metrics: Record<string, Metric> = {};
  const add = (name: string, value: number | undefined, formula: string, inputs: Record<string, number>) => {
    if (value === undefined || !Number.isFinite(value)) return false;
    metrics[name] = { value, formula, inputs };
    return true;
  };
  const need = (metric: string, ...fields: string[]) => {
    warnings.push(`${metric} omitted — missing input(s): ${fields.join(", ")}.`);
  };

  // ---- MRR / ARR ----------------------------------------------------------
  const currentMrr = n.mrr ?? n.startingMrr;
  if (currentMrr !== undefined) {
    add("mrr", currentMrr, "MRR = sum of active monthly recurring revenue", { mrr: currentMrr });
    add("arr", currentMrr * 12, "ARR = MRR × 12", { mrr: currentMrr });
  } else {
    need("MRR/ARR", "mrr or startingMrr");
  }

  // ---- MRR movement / net new ---------------------------------------------
  const mv = {
    newMrr: n.newMrr,
    expansionMrr: n.expansionMrr,
    reactivationMrr: n.reactivationMrr,
    contractionMrr: n.contractionMrr,
    churnedMrr: n.churnedMrr,
  };
  if (
    mv.newMrr !== undefined ||
    mv.expansionMrr !== undefined ||
    mv.contractionMrr !== undefined ||
    mv.churnedMrr !== undefined ||
    mv.reactivationMrr !== undefined
  ) {
    const nw = mv.newMrr ?? 0;
    const ex = mv.expansionMrr ?? 0;
    const re = mv.reactivationMrr ?? 0;
    const co = mv.contractionMrr ?? 0;
    const ch = mv.churnedMrr ?? 0;
    add(
      "netNewMrr",
      nw + ex + re - co - ch,
      "Net new MRR = new + expansion + reactivation − contraction − churned",
      { newMrr: nw, expansionMrr: ex, reactivationMrr: re, contractionMrr: co, churnedMrr: ch },
    );
  }

  // ---- Churn --------------------------------------------------------------
  if (n.customersAtStart !== undefined && n.customersLost !== undefined) {
    const logo = safeDiv(n.customersLost, n.customersAtStart);
    if (logo !== undefined) {
      add("logoChurnMonthly", logo, "Logo churn = customers lost / customers at start", {
        customersLost: n.customersLost,
        customersAtStart: n.customersAtStart,
      });
      add("logoChurnAnnualized", annualizeChurn(logo), "Annualized = 1 − (1 − monthly)^12", {
        monthly: logo,
      });
    } else {
      warnings.push("Logo churn omitted — customers at start is zero.");
    }
  }

  if (n.startingMrr !== undefined && n.startingMrr !== 0) {
    const start = n.startingMrr;
    const ch = n.churnedMrr;
    const co = n.contractionMrr;
    const ex = n.expansionMrr;
    if (ch !== undefined) {
      const gross = ch / start;
      add("grossRevenueChurnMonthly", gross, "Gross revenue churn = churned MRR / starting MRR", {
        churnedMrr: ch,
        startingMrr: start,
      });
      add("grossRevenueChurnAnnualized", annualizeChurn(gross), "Annualized = 1 − (1 − monthly)^12", {
        monthly: gross,
      });
    }
    if (ch !== undefined && co !== undefined && ex !== undefined) {
      add(
        "netRevenueChurn",
        (ch + co - ex) / start,
        "Net revenue churn = (churned + contraction − expansion) / starting MRR",
        { churnedMrr: ch, contractionMrr: co, expansionMrr: ex, startingMrr: start },
      );
    }
    if (ch !== undefined && co !== undefined && ex !== undefined) {
      add(
        "nrr",
        (start + ex - co - ch) / start,
        "NRR = (starting + expansion − contraction − churned) / starting MRR",
        { startingMrr: start, expansionMrr: ex, contractionMrr: co, churnedMrr: ch },
      );
      add("grr", (start - co - ch) / start, "GRR = (starting − contraction − churned) / starting MRR", {
        startingMrr: start,
        contractionMrr: co,
        churnedMrr: ch,
      });
    }
  } else if (n.churnedMrr !== undefined || n.expansionMrr !== undefined) {
    warnings.push("Revenue churn / NRR / GRR omitted — starting MRR is missing or zero.");
  }

  // ---- ARPA ---------------------------------------------------------------
  const arpa =
    n.arpa ??
    (currentMrr !== undefined && n.customersAtStart !== undefined && n.customersAtStart > 0
      ? currentMrr / n.customersAtStart
      : undefined);
  if (arpa !== undefined) {
    add("arpa", arpa, "ARPA = MRR / customers", { arpa });
  }

  // ---- CAC / payback / LTV ------------------------------------------------
  if (n.salesMarketingSpend !== undefined && n.newCustomers !== undefined) {
    const cac = safeDiv(n.salesMarketingSpend, n.newCustomers);
    if (cac !== undefined) {
      add("cac", cac, "CAC = sales+marketing spend / new customers acquired", {
        salesMarketingSpend: n.salesMarketingSpend,
        newCustomers: n.newCustomers,
      });

      // CAC payback needs ARPA and gross margin.
      if (arpa !== undefined && n.grossMargin !== undefined) {
        const payback = safeDiv(cac, arpa * n.grossMargin);
        if (payback !== undefined) {
          add("cacPaybackMonths", payback, "CAC payback = CAC / (ARPA × gross margin)", {
            cac,
            arpa,
            grossMargin: n.grossMargin,
          });
          if (payback > 12) flags.push(`CAC payback ${payback.toFixed(1)} months exceeds the 12-month healthy threshold.`);
        } else {
          warnings.push("CAC payback omitted — ARPA × gross margin is zero.");
        }
      } else if (n.grossMargin === undefined) {
        warnings.push("CAC payback omitted — gross margin not provided.");
      }
    } else {
      warnings.push("CAC omitted — new customers acquired is zero.");
    }
  }

  // LTV = (ARPA × gross margin) / revenue churn rate.
  const churnRate = metrics.grossRevenueChurnMonthly?.value;
  if (arpa !== undefined && n.grossMargin !== undefined && churnRate !== undefined) {
    const ltv = safeDiv(arpa * n.grossMargin, churnRate);
    if (ltv !== undefined) {
      add("ltv", ltv, "LTV = (ARPA × gross margin) / monthly revenue churn rate", {
        arpa,
        grossMargin: n.grossMargin,
        revenueChurnRate: churnRate,
      });
      const cac = metrics.cac?.value;
      if (cac !== undefined) {
        const ratio = safeDiv(ltv, cac);
        if (ratio !== undefined) {
          add("ltvCacRatio", ratio, "LTV:CAC = LTV / CAC", { ltv, cac });
          if (ratio < 3) flags.push(`LTV:CAC ratio ${ratio.toFixed(2)} is below the healthy threshold of 3.`);
        }
      }
    } else {
      warnings.push("LTV omitted — revenue churn rate is zero.");
    }
  } else if (arpa !== undefined && n.grossMargin === undefined && churnRate !== undefined) {
    warnings.push("LTV omitted — gross margin not provided.");
  }

  // ---- Runway / burn / quick ratio / Rule of 40 ---------------------------
  if (n.cash !== undefined && n.netMonthlyBurn !== undefined) {
    if (n.netMonthlyBurn > 0) {
      add("runwayMonths", n.cash / n.netMonthlyBurn, "Runway = cash / net monthly burn", {
        cash: n.cash,
        netMonthlyBurn: n.netMonthlyBurn,
      });
    } else {
      warnings.push("Runway omitted — net monthly burn is zero or negative (cash-flow positive).");
    }
    add("burnRate", n.netMonthlyBurn, "Burn rate = net monthly cash burn", {
      netMonthlyBurn: n.netMonthlyBurn,
    });
  }

  if (n.newMrr !== undefined || n.expansionMrr !== undefined || n.contractionMrr !== undefined || n.churnedMrr !== undefined) {
    const gained = (n.newMrr ?? 0) + (n.expansionMrr ?? 0);
    const lost = (n.contractionMrr ?? 0) + (n.churnedMrr ?? 0);
    const qr = safeDiv(gained, lost);
    if (qr !== undefined) {
      add("quickRatio", qr, "Quick ratio = (new + expansion) / (contraction + churned)", {
        gained,
        lost,
      });
    } else {
      warnings.push("Quick ratio omitted — contraction + churned MRR is zero.");
    }
  }

  if (n.growthRatePct !== undefined && n.profitMarginPct !== undefined) {
    add("ruleOf40", n.growthRatePct + n.profitMarginPct, "Rule of 40 = growth% + profit margin%", {
      growthRatePct: n.growthRatePct,
      profitMarginPct: n.profitMarginPct,
    });
  }

  if (Object.keys(metrics).length === 0) {
    warnings.push("No metrics could be computed from the given inputs.");
  }

  return { metrics, flags, warnings };
}
