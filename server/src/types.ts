import { z } from "zod";

/**
 * Zod schemas (validated at the MCP boundary) plus inferred types and output
 * interfaces. Every numeric input is `.finite()` and magnitude-capped so a
 * hostile value like "1e309"/NaN/Infinity is rejected before any formula runs
 * (§S items 1 & 6). CSV inputs are byte/row-capped (§S item 1).
 */

// ---- Hard input bounds -----------------------------------------------------

export const MAX_CSV_BYTES = 5_000_000;
export const MAX_ROWS = 50_000;
export const MAX_COLUMNS = 200;
export const MAX_CELL_LEN = 10_000;
export const MAX_PERIOD_LEN = 64;
export const MAX_SNAPSHOTS = 500;
export const MAX_SNAPSHOT_BYTES = 2_000_000;
export const MAX_MAGNITUDE = 1_000_000_000_000; // 1e12 — bounds any single number.

// ---- Numeric primitives ----------------------------------------------------

/** A finite number within a sane magnitude — rejects NaN/Infinity/1e309. */
const num = () =>
  z.number().finite().gte(-MAX_MAGNITUDE).lte(MAX_MAGNITUDE);

/** A non-negative finite money/count value. */
const nonNeg = () => num().gte(0);

/** A gross-margin fraction in [0, 1]. */
const fraction = () => z.number().finite().gte(0).lte(1);

/** A non-negative integer count. */
const count = () => z.number().int().gte(0).lte(MAX_MAGNITUDE);

// ---- Aggregated numeric inputs (input mode 2) ------------------------------

// All optional: the user supplies whatever totals they have. A metric whose
// required inputs are absent is omitted with a warning — never invented.
export const AggregatedNumbersSchema = z
  .object({
    startingMrr: nonNeg().optional(),
    mrr: nonNeg().optional(),
    newMrr: nonNeg().optional(),
    expansionMrr: nonNeg().optional(),
    contractionMrr: nonNeg().optional(),
    churnedMrr: nonNeg().optional(),
    reactivationMrr: nonNeg().optional(),
    customersAtStart: count().optional(),
    customersLost: count().optional(),
    newCustomers: count().optional(),
    arpa: nonNeg().optional(),
    salesMarketingSpend: nonNeg().optional(),
    grossMargin: fraction().optional(),
    cash: nonNeg().optional(),
    netMonthlyBurn: num().optional(),
    growthRatePct: num().optional(),
    profitMarginPct: num().optional(),
  })
  .strict(); // rejects unknown keys, including __proto__/constructor (§S item 3).
export type AggregatedNumbers = z.infer<typeof AggregatedNumbersSchema>;

// ---- CSV column mapping ----------------------------------------------------

/** The only target fields a column may map to (allowlist — §S item 3). */
export const MAPPING_TARGETS = [
  "customer_id",
  "mrr",
  "amount",
  "plan",
  "status",
  "signup_date",
  "churn_date",
] as const;
export type MappingTarget = (typeof MAPPING_TARGETS)[number];

// `.strict()` makes an unknown target (or __proto__) a validation error.
export const ColumnMappingSchema = z
  .object({
    customer_id: z.string().max(MAX_CELL_LEN).optional(),
    mrr: z.string().max(MAX_CELL_LEN).optional(),
    amount: z.string().max(MAX_CELL_LEN).optional(),
    plan: z.string().max(MAX_CELL_LEN).optional(),
    status: z.string().max(MAX_CELL_LEN).optional(),
    signup_date: z.string().max(MAX_CELL_LEN).optional(),
    churn_date: z.string().max(MAX_CELL_LEN).optional(),
  })
  .strict();
export type ColumnMapping = z.infer<typeof ColumnMappingSchema>;

// ---- analyze_csv -----------------------------------------------------------

export const AnalyzeCsvInputSchema = z.object({
  csvText: z.string().max(MAX_CSV_BYTES, "CSV exceeds the size limit"),
});
export type AnalyzeCsvInput = z.infer<typeof AnalyzeCsvInputSchema>;

export interface AnalyzeCsvResult {
  columns: string[];
  suggestedMapping: ColumnMapping;
  rowCount: number;
  warnings: string[];
}

// ---- compute_metrics -------------------------------------------------------

export const ComputeOptionsSchema = z
  .object({
    periodDays: z.number().int().gte(1).lte(3660).optional(),
  })
  .strict();
export type ComputeOptions = z.infer<typeof ComputeOptionsSchema>;

// Two input modes, discriminated on `mode`.
export const ComputeMetricsInputSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("aggregated"),
    numbers: AggregatedNumbersSchema,
    options: ComputeOptionsSchema.optional(),
  }),
  z.object({
    mode: z.literal("csv"),
    csvText: z.string().max(MAX_CSV_BYTES),
    mapping: ColumnMappingSchema,
    // Supplemental totals not present in the CSV (spend, cash, margin, …).
    numbers: AggregatedNumbersSchema.optional(),
    options: ComputeOptionsSchema.optional(),
  }),
]);
export type ComputeMetricsInput = z.infer<typeof ComputeMetricsInputSchema>;

// A permissive shape used only to ADVERTISE the tool's inputs to MCP clients
// (a discriminated union is not a raw zod shape). Actual validation always goes
// through ComputeMetricsInputSchema.parse() in the handler.
export const ComputeMetricsWireSchema = {
  mode: z.enum(["aggregated", "csv"]),
  numbers: AggregatedNumbersSchema.optional(),
  csvText: z.string().max(MAX_CSV_BYTES).optional(),
  mapping: ColumnMappingSchema.optional(),
  options: ComputeOptionsSchema.optional(),
};

/** A single computed metric: the value plus an audit trail. */
export interface Metric {
  value: number;
  formula: string;
  inputs: Record<string, number>;
}

export interface ComputeMetricsResult {
  metrics: Record<string, Metric>;
  flags: string[];
  warnings: string[];
}

// ---- explain_metric --------------------------------------------------------

export const ExplainMetricInputSchema = z.object({
  name: z.string().min(1).max(64),
});
export type ExplainMetricInput = z.infer<typeof ExplainMetricInputSchema>;

export interface MetricExplanation {
  name: string;
  formula: string;
  definition: string;
  healthyRange: string;
}

// ---- Snapshot history ------------------------------------------------------

// A period label like "2026-Q1", "2026-07", "FY2026". Contains characters the
// on-disk allowlist forbids ("." is not allowed either), so it is validated
// here and reversibly encoded before storage.
export const PERIOD_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const PeriodSchema = z
  .string()
  .max(MAX_PERIOD_LEN)
  .regex(PERIOD_RE, "period: alphanumeric plus . _ - , max 64 chars");
export type Period = z.infer<typeof PeriodSchema>;

export const SaveSnapshotInputSchema = z.object({
  period: PeriodSchema,
  metrics: z.unknown(),
});
export type SaveSnapshotInput = z.infer<typeof SaveSnapshotInputSchema>;

export interface StoredSnapshot {
  period: string;
  metrics: unknown;
  savedAt: string;
}

export interface SnapshotSummary {
  period: string;
  savedAt: string;
}
