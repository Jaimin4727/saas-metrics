#!/usr/bin/env bash
# SessionStart hook for the saas-metrics plugin.
#
# The plugin's MCP server is shipped as a fully bundled, dependency-free
# build (server/dist/index.cjs), so no npm install is required at runtime.
# This hook only guarantees that the persistent data directory exists so
# the server can persist metric snapshots across sessions and plugin
# updates. It is idempotent and exits quickly.
set -euo pipefail

DATA_DIR="${CLAUDE_PLUGIN_DATA:-}"
if [ -n "$DATA_DIR" ]; then
  mkdir -p "$DATA_DIR/store"
fi

exit 0
