// Security test suite — proves the §S hardening items with executable checks.
// Spawns the bundled server over stdio with a real FileStorage data dir.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Buffer } from "node:buffer";

const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } };
const parse = (res) => JSON.parse(res.content[0].text);
const text = (res) => res.content[0].text;

const dataDir = mkdtempSync(join(tmpdir(), "saas-sec-"));
const serverPath = fileURLToPath(new URL("../dist/index.cjs", import.meta.url));

const transport = new StdioClientTransport({
  command: "node",
  args: [serverPath],
  env: { ...process.env, SAAS_METRICS_DATA_DIR: dataDir },
});
const client = new Client({ name: "security", version: "0.0.0" });
await client.connect(transport);

// §S-1 — oversize CSV rejected.
const huge = "a,b\n" + "x,y\n".repeat(2_000_000); // > 5 MB
assert((await client.callTool({ name: "analyze_csv", arguments: { csvText: huge } })).isError === true,
  "§S-1 oversize CSV rejected");

// §S-1 — too many rows rejected.
const manyRows = "id,mrr\n" + "c,1\n".repeat(50_001);
assert((await client.callTool({ name: "compute_metrics", arguments: {
  mode: "csv", csvText: manyRows, mapping: { customer_id: "id", mrr: "mrr" },
} })).isError === true, "§S-1 row cap enforced");

// §S-3 — mapping to a non-allowlisted / __proto__ target is rejected. These use
// JSON.parse so `__proto__` is a real own KEY (an object literal would treat it
// as prototype-setting syntax and drop it), simulating a hostile JSON payload.
for (const raw of ['{"__proto__":"id"}', '{"evil":"id"}', '{"constructor":"x"}']) {
  const res = await client.callTool({ name: "compute_metrics", arguments: {
    mode: "csv", csvText: "id,mrr\nc,1\n", mapping: JSON.parse(raw),
  } });
  assert(res.isError === true, `§S-3 mapping ${raw} rejected`);
}

// §S-3 — a __proto__ column header does not pollute Object.prototype, and a
// __proto__ key inside a saved snapshot payload is stored as inert data.
const protoCsv = 'customer_id,mrr,__proto__\nc1,100,polluted\nc2,200,polluted\n';
const pc = parse(await client.callTool({ name: "compute_metrics", arguments: {
  mode: "csv", csvText: protoCsv, mapping: { customer_id: "customer_id", mrr: "mrr" },
} }));
assert(pc.metrics.mrr.value === 300, "§S-3 CSV with __proto__ header computes correctly");
assert({}.polluted === undefined, "§S-3 Object.prototype not polluted by CSV");
await client.callTool({ name: "save_snapshot", arguments: {
  period: "2050-Q1", metrics: JSON.parse('{"__proto__":{"polluted":true},"ok":1}'),
} });
const gp = parse(await client.callTool({ name: "get_snapshot", arguments: { period: "2050-Q1" } }));
assert(gp.metrics.ok === 1 && {}.polluted === undefined, "§S-3 __proto__ snapshot payload inert");

// §S-6 — non-finite / garbage numeric inputs rejected or bounded, never NaN.
assert((await client.callTool({ name: "compute_metrics", arguments: {
  mode: "aggregated", numbers: { grossMargin: 5 },
} })).isError === true, "§S-6 out-of-range gross margin rejected");
// Garbage/overflow CSV cells are skipped, not propagated as NaN/Infinity.
const garbage = 'id,mrr\nc1,100\nc2,1e309\nc3,=cmd()\nc4,NaN\nc5,"10,000"\n';
const gc = parse(await client.callTool({ name: "compute_metrics", arguments: {
  mode: "csv", csvText: garbage, mapping: { customer_id: "id", mrr: "mrr" },
} }));
assert(gc.metrics.mrr.value === 100 + 10000, "§S-6 c1 + c5(10,000) counted; 1e309/=cmd()/NaN skipped");
assert(Number.isFinite(gc.metrics.mrr.value), "§S-6 MRR is finite, never NaN/Infinity");
assert(gc.warnings.some((w) => w.includes("non-numeric")), "§S-6 warns about skipped cells");

// §S-2 — period traversal rejected; dotted/underscored periods isolate + round-trip.
for (const bad of ["../../etc", "a/b", "..", ".", "a b"]) {
  assert((await client.callTool({ name: "get_snapshot", arguments: { period: bad } })).isError === true,
    `§S-2 invalid period "${bad}" rejected`);
}
await client.callTool({ name: "save_snapshot", arguments: { period: "2026.07", metrics: { tag: "dot" } } });
await client.callTool({ name: "save_snapshot", arguments: { period: "2026_07", metrics: { tag: "underscore" } } });
const dot = parse(await client.callTool({ name: "get_snapshot", arguments: { period: "2026.07" } }));
const us = parse(await client.callTool({ name: "get_snapshot", arguments: { period: "2026_07" } }));
assert(dot.metrics.tag === "dot" && us.metrics.tag === "underscore", "§S-2 '.' vs '_' periods isolated + round-trip");

// §S-2 — persisted files stay inside the data dir root.
const files = readdirSync(dataDir);
assert(files.length >= 3 && files.every((f) => f.endsWith(".json") && !f.includes("/") && !f.includes("..")),
  "§S-2 stored files confined to data dir");

// §S-8 — corrupt on-disk JSON -> STORAGE_ERROR (not a crash); list still works.
const corruptPeriod = "2099-Q9";
const corruptFile = "snapshot-" + Buffer.from(corruptPeriod, "utf8").toString("hex") + ".json";
writeFileSync(join(dataDir, corruptFile), "{ broken json ", "utf8");
const corrupt = await client.callTool({ name: "get_snapshot", arguments: { period: corruptPeriod } });
assert(corrupt.isError === true && text(corrupt).includes("STORAGE_ERROR"), "§S-8 corrupt read -> STORAGE_ERROR");
const listAfter = parse(await client.callTool({ name: "list_snapshots", arguments: {} }));
assert(Array.isArray(listAfter.snapshots) && listAfter.snapshots.length >= 3, "§S-8 list skips corrupt entry");

// §S-7 — error messages leak no absolute paths or stack frames.
assert(!text(corrupt).includes(dataDir) && !text(corrupt).includes("/private/") && !/\n\s*at\s/.test(text(corrupt)),
  "§S-7 error message leaks no path/stack");

console.log("SECURITY TEST PASSED");
await client.close();
