#!/usr/bin/env sh
# Run the RenkonOS MCP server from a release binary (stdio transport).
#
# Requires:
#   - DATABASE_URL pointing at Postgres+pgvector
#   - inference env (RENKONOS_OLLAMA_HOST or RENKONOS_OPENROUTER_API_KEY)
#   - ingestion-worker running for queued ingest jobs to complete
#
# Usage (Claude Desktop):
#   "command": "/path/to/renkonos/scripts/mcp-stdio-wrapper.sh"
#   "env": { "DATABASE_URL": "...", "RENKONOS_HOME": "..." }

set -e

ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
BIN="${RENKONOS_MCP_BIN:-$ROOT/dist/binaries/linux-x64/renkonos-mcp-server}"

if [ ! -x "$BIN" ]; then
  echo "renkonos MCP binary not found at $BIN" >&2
  echo "Download from GitHub Releases or run: bun run scripts/build-binaries.ts" >&2
  exit 1
fi

exec "$BIN"
