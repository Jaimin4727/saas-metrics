import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isPluginError } from "../errors.js";
import { analyzeCsv } from "../core/csv.service.js";
import { computeMetrics } from "../core/metrics.service.js";
import { explainMetric } from "../core/explain.service.js";
import type { SnapshotService } from "../core/snapshot.service.js";
import {
  AnalyzeCsvInputSchema,
  ComputeMetricsInputSchema,
  ComputeMetricsWireSchema,
  ExplainMetricInputSchema,
  PeriodSchema,
  SaveSnapshotInputSchema,
} from "../types.js";

/**
 * MCP adapter: the only file that knows about the Model Context Protocol.
 * It maps core services onto MCP tools, validates every input with zod at the
 * boundary, and converts thrown PluginErrors into MCP error results. Core
 * services never import from this file.
 */

interface ToolResult {
  [x: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

function ok(payload: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

function fail(e: unknown): ToolResult {
  const message = isPluginError(e)
    ? `[${e.code}] ${e.message}`
    : e instanceof Error
      ? `[INTERNAL] ${e.message}`
      : "[INTERNAL] Unknown error";
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Wraps a handler so any thrown error becomes a structured MCP error. */
function guarded<A>(fn: (args: A) => unknown): (args: A) => Promise<ToolResult> {
  return async (args: A) => {
    try {
      return ok(await fn(args));
    } catch (e) {
      return fail(e);
    }
  };
}

export function buildServer(snapshots: SnapshotService): McpServer {
  const server = new McpServer({ name: "saas-metrics", version: "0.1.0" });

  server.registerTool(
    "analyze_csv",
    {
      title: "Analyze a CSV export",
      description:
        "Deterministically parse the text of an uploaded subscription/revenue CSV (the host reads " +
        "the file and passes its text — the server never reads files or the network). Returns the " +
        "detected column headers, a suggested mapping to known fields (customer_id, mrr, amount, " +
        "plan, status, signup_date, churn_date), and the row count. Propose the mapping to the user " +
        "before computing metrics.",
      inputSchema: AnalyzeCsvInputSchema.shape,
    },
    guarded((args) => analyzeCsv(AnalyzeCsvInputSchema.parse(args))),
  );

  server.registerTool(
    "compute_metrics",
    {
      title: "Compute SaaS metrics",
      description:
        "Deterministically compute SaaS metrics (MRR/ARR, MRR movement, logo/gross/net churn, " +
        "NRR/GRR, CAC, CAC payback, LTV, LTV:CAC, runway, burn, quick ratio, Rule of 40). Two input " +
        "modes: { mode: 'aggregated', numbers } for already-totaled figures, or { mode: 'csv', " +
        "csvText, mapping, numbers? } to derive revenue/customers from rows. Every metric carries " +
        "its formula and exact inputs; a metric whose inputs are missing is OMITTED with a warning — " +
        "never invented. Quote the returned numbers verbatim; never compute them yourself.",
      inputSchema: ComputeMetricsWireSchema,
    },
    // The discriminated union needs a full parse, so re-validate inside.
    guarded((args) => computeMetrics(ComputeMetricsInputSchema.parse(args))),
  );

  server.registerTool(
    "explain_metric",
    {
      title: "Explain a metric",
      description:
        "Return the canonical formula, definition, and healthy range for a named SaaS metric " +
        "(e.g. 'nrr', 'cac payback', 'ltv:cac', 'rule of 40'). Deterministic reference so " +
        "explanations stay consistent.",
      inputSchema: ExplainMetricInputSchema.shape,
    },
    guarded((args) => explainMetric(ExplainMetricInputSchema.parse(args))),
  );

  server.registerTool(
    "save_snapshot",
    {
      title: "Save a metrics snapshot",
      description:
        "Persist a computed metric set under a period label (e.g. '2026-Q1') for period-over-period " +
        "comparison. Re-saving the same period overwrites it.",
      inputSchema: SaveSnapshotInputSchema.shape,
    },
    guarded((args) => snapshots.saveSnapshot(SaveSnapshotInputSchema.parse(args))),
  );

  server.registerTool(
    "list_snapshots",
    {
      title: "List metrics snapshots",
      description: "List all saved snapshots with their period label and save timestamp.",
      inputSchema: {},
    },
    guarded(() => ({ snapshots: snapshots.listSnapshots() })),
  );

  server.registerTool(
    "get_snapshot",
    {
      title: "Get a metrics snapshot",
      description: "Fetch a stored snapshot by its period label.",
      inputSchema: { period: PeriodSchema },
    },
    guarded(({ period }: { period: string }) => snapshots.getSnapshot(period)),
  );

  server.registerTool(
    "delete_snapshot",
    {
      title: "Delete a metrics snapshot",
      description: "Delete a stored snapshot by its period label.",
      inputSchema: { period: PeriodSchema },
    },
    guarded(({ period }: { period: string }) => snapshots.deleteSnapshot(period)),
  );

  return server;
}
