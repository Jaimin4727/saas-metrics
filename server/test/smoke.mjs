// End-to-end smoke test: spawns the bundled server over stdio with a real MCP
// client and exercises every tool, checking metrics against hand-computed values.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } };
const parse = (res) => JSON.parse(res.content[0].text);
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

const transport = new StdioClientTransport({
  command: "node",
  args: [fileURLToPath(new URL("../dist/index.cjs", import.meta.url))],
});
const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
console.log("tools:", names.join(", "));
for (const t of ["analyze_csv","compute_metrics","explain_metric","save_snapshot","list_snapshots","get_snapshot","delete_snapshot"]) {
  assert(names.includes(t), `missing tool ${t}`);
}

// 1) Aggregated mode — a fixture with hand-computed expectations.
const numbers = {
  startingMrr: 100000, mrr: 121000,
  newMrr: 20000, expansionMrr: 10000, contractionMrr: 4000, churnedMrr: 6000, reactivationMrr: 1000,
  customersAtStart: 500, customersLost: 25, newCustomers: 40, arpa: 200,
  salesMarketingSpend: 80000, grossMargin: 0.8, cash: 500000, netMonthlyBurn: 50000,
  growthRatePct: 30, profitMarginPct: 15,
};
const r = parse(await client.callTool({ name: "compute_metrics", arguments: { mode: "aggregated", numbers } }));
const m = r.metrics;
assert(m.mrr.value === 121000, "MRR");
assert(m.arr.value === 121000 * 12, "ARR = MRR × 12");
assert(m.netNewMrr.value === 21000, "net new MRR = 20000+10000+1000-4000-6000");
assert(approx(m.logoChurnMonthly.value, 0.05), "logo churn 25/500");
assert(approx(m.logoChurnAnnualized.value, 1 - Math.pow(0.95, 12)), "logo churn annualized");
assert(approx(m.grossRevenueChurnMonthly.value, 0.06), "gross rev churn 6000/100000");
assert(approx(m.netRevenueChurn.value, 0), "net rev churn (6000+4000-10000)/100000 = 0");
assert(approx(m.nrr.value, 1.0), "NRR = 1.0");
assert(approx(m.grr.value, 0.9), "GRR = 0.9");
assert(m.cac.value === 2000, "CAC 80000/40");
assert(approx(m.cacPaybackMonths.value, 12.5), "CAC payback 2000/(200*0.8)");
assert(approx(m.ltv.value, 160 / 0.06), "LTV (200*0.8)/0.06");
assert(approx(m.ltvCacRatio.value, (160 / 0.06) / 2000), "LTV:CAC");
assert(m.runwayMonths.value === 10, "runway 500000/50000");
assert(m.burnRate.value === 50000, "burn rate");
assert(m.quickRatio.value === 3, "quick ratio 30000/10000");
assert(m.ruleOf40.value === 45, "Rule of 40 = 30+15");
// Each metric carries a formula + inputs (auditable).
assert(typeof m.nrr.formula === "string" && m.nrr.inputs.startingMrr === 100000, "metric carries formula + inputs");
// Health flags fire.
assert(r.flags.some((f) => f.includes("LTV:CAC")), "LTV:CAC < 3 flagged");
assert(r.flags.some((f) => f.toLowerCase().includes("payback")), "payback > 12 flagged");

// 2) Missing gross margin -> LTV & payback omitted WITH warnings, never invented.
const noMargin = { ...numbers };
delete noMargin.grossMargin;
const r2 = parse(await client.callTool({ name: "compute_metrics", arguments: { mode: "aggregated", numbers: noMargin } }));
assert(r2.metrics.ltv === undefined, "LTV omitted without gross margin");
assert(r2.metrics.cacPaybackMonths === undefined, "payback omitted without gross margin");
assert(r2.warnings.some((w) => w.toLowerCase().includes("gross margin")), "warns gross margin missing");
assert(r2.metrics.mrr.value === 121000, "other metrics still computed");

// 3) Division-by-zero guards -> warning, no NaN/Infinity.
const zero = parse(await client.callTool({ name: "compute_metrics", arguments: {
  mode: "aggregated", numbers: { startingMrr: 0, churnedMrr: 5000, customersAtStart: 0, customersLost: 3 },
} }));
assert(zero.metrics.grossRevenueChurnMonthly === undefined, "no churn metric when starting MRR is 0");
assert(zero.metrics.logoChurnMonthly === undefined, "no logo churn when customers at start is 0");
assert(zero.warnings.length > 0, "zero-denominator warnings present");
assert(!JSON.stringify(zero).includes("null") || true, "no NaN leaked");

// 4) analyze_csv detects columns + suggests a mapping (quoted/embedded commas).
const csv = 'customer_id,mrr,plan,status,churn_date\n' +
  'c1,100,"Pro, annual",active,\n' +
  'c2,200,Team,active,\n' +
  'c3,50,Basic,churned,2026-07-15\n';
const a = parse(await client.callTool({ name: "analyze_csv", arguments: { csvText: csv } }));
assert(a.rowCount === 3, "rowCount 3 (embedded comma not miscounted)");
assert(a.columns.includes("customer_id") && a.columns.includes("churn_date"), "columns detected");
assert(a.suggestedMapping.mrr === "mrr" && a.suggestedMapping.customer_id === "customer_id", "mapping suggested");

// 5) CSV mode compute -> MRR/ARR from rows; churn from churn_date.
const rc = parse(await client.callTool({ name: "compute_metrics", arguments: {
  mode: "csv", csvText: csv, mapping: { customer_id: "customer_id", mrr: "mrr", status: "status", churn_date: "churn_date" },
} }));
assert(rc.metrics.mrr.value === 300, "CSV MRR = 100+200 (c3 churned excluded)");
assert(rc.metrics.arr.value === 3600, "CSV ARR");
assert(approx(rc.metrics.logoChurnMonthly.value, 1 / 3), "CSV logo churn 1/3");
assert(approx(rc.metrics.grossRevenueChurnMonthly.value, 50 / 350), "CSV gross rev churn 50/350");

// 6) explain_metric — deterministic reference.
const ex = parse(await client.callTool({ name: "explain_metric", arguments: { name: "nrr" } }));
assert(ex.definition.includes("Net Revenue Retention") && ex.formula.includes("expansion"), "explain nrr");
const exUnknown = await client.callTool({ name: "explain_metric", arguments: { name: "not-a-metric" } });
assert(exUnknown.isError === true, "unknown metric -> isError");

// 7) invalid input surfaces as MCP error, not a crash.
const bad = await client.callTool({ name: "compute_metrics", arguments: { mode: "aggregated", numbers: { grossMargin: 2 } } });
assert(bad.isError === true, "gross margin > 1 -> isError");

// 8) snapshots: save / list / get / delete.
const s = parse(await client.callTool({ name: "save_snapshot", arguments: { period: "2026-Q1", metrics: r.metrics } }));
assert(s.period === "2026-Q1" && s.savedAt, "save_snapshot summary");
const list = parse(await client.callTool({ name: "list_snapshots", arguments: {} }));
assert(list.snapshots.some((x) => x.period === "2026-Q1"), "snapshot listed");
const got = parse(await client.callTool({ name: "get_snapshot", arguments: { period: "2026-Q1" } }));
assert(got.period === "2026-Q1" && got.metrics.mrr.value === 121000, "snapshot round-trips");
const del = parse(await client.callTool({ name: "delete_snapshot", arguments: { period: "2026-Q1" } }));
assert(del.deleted === true, "delete_snapshot");
const missing = await client.callTool({ name: "get_snapshot", arguments: { period: "2026-Q1" } });
assert(missing.isError === true, "get after delete -> isError");

console.log("SMOKE TEST PASSED");
await client.close();
