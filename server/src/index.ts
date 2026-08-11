import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "./adapters/mcp.server.js";
import { SnapshotService } from "./core/snapshot.service.js";
import { FileStorage, MemoryStorage, type Storage } from "./ports/storage.js";

/**
 * Composition root. The only place that reads the environment and picks
 * concrete implementations for the ports.
 *
 * SAAS_METRICS_DATA_DIR is injected by the host via .mcp.json and points inside
 * ${CLAUDE_PLUGIN_DATA}, the plugin's sandboxed persistent directory. The
 * server never touches the filesystem outside it. Without the variable (e.g.
 * when run ad hoc in tests) it falls back to in-memory storage.
 */
async function main(): Promise<void> {
  const dataDir = process.env.SAAS_METRICS_DATA_DIR;
  const storage: Storage = dataDir ? new FileStorage(dataDir) : new MemoryStorage();

  const snapshots = new SnapshotService(storage);
  const server = buildServer(snapshots);

  // stdout is the MCP protocol channel — diagnostics go to stderr only.
  console.error(`[saas-metrics] MCP server starting (storage: ${dataDir ? "file" : "memory"})`);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[saas-metrics] fatal:", err);
  process.exit(1);
});
