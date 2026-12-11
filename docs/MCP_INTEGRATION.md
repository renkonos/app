# RenkonOS MCP Integration Guide

This guide explains how to integrate the RenkonOS MCP server into various AI clients.

## Quick Start (Bun)

RenkonOS is built with Bun. To run the MCP server, ensure you have Bun installed.

### Root Script
You can run the MCP server from the root of the repository:
```bash
bun mcp
```

## Client Configurations

### Claude Desktop
Add the following to your `claude_desktop_config.json` (usually in `~/Library/Application Support/Claude/` on macOS or `%APPDATA%/Claude/` on Windows):

```json
{
  "mcpServers": {
    "renkonos": {
      "command": "bun",
      "args": ["run", "--cwd", "/absolute/path/to/renkonos", "mcp"],
      "env": {
        "DATABASE_URL": "postgresql://postgres:postgres@localhost:5432/postgres",
        "RENKONOS_HOME": "/absolute/path/to/your/.renkonos"
      }
    }
  }
}
```

### Claude Code
When using Claude Code, you can add the server via the configuration file or environment variables.

```json
{
  "mcpServers": {
    "renkonos": {
      "command": "bun",
      "args": ["run", "--cwd", "/absolute/path/to/renkonos", "mcp"]
    }
  }
}
```

### Gemini CLI
Add this to your `mcpServers` section in your Gemini CLI `settings.json`:

```json
"renkonos": {
  "url": "http://localhost:4861/mcp",
  "headers": {
    "X-API-Key": "<set-local-api-key>",
    "X-Workspace-Id": "my-work-profile"
  }
}
```

Use local-only configuration for real credentials. Do not commit live API keys in tracked config files.

## Transport Security

`TRANSPORT=stdio` does not require an API key.

For any non-stdio transport, including the Streamable HTTP `TRANSPORT=sse` compatibility mode, RenkonOS now enforces one of these startup modes:

1. Set `RENKONOS_API_KEY` and send it in the `X-API-Key` header.
2. Set `RENKONOS_ALLOW_UNAUTH=1` for local development only.

If you start a non-stdio transport without `RENKONOS_API_KEY`, the server exits with an error and points back to this document. When `RENKONOS_ALLOW_UNAUTH=1` is set, the server starts but logs a warning once at startup and allows unauthenticated requests through.

By default, the Streamable HTTP server binds to `127.0.0.1` and only accepts browser `Origin` headers from `http://localhost` and `http://127.0.0.1` on any port. Override these defaults explicitly with `MCP_BIND_HOST` and `MCP_ALLOWED_ORIGINS` if you need a different deployment shape. The `Origin` allowlist applies to every route, not just `/mcp`.

### Host validation (DNS rebinding)

`Host` headers are checked against `MCP_ALLOWED_HOSTS`. When that variable is unset the behaviour depends on the bind:

- **Loopback bind** (the default, or an explicit loopback `MCP_BIND_HOST`) — only `localhost`, `127.0.0.1`, and `[::1]` are accepted, with any port. This is the case DNS rebinding actually targets: a browser on the same machine resolving an attacker-controlled domain to your loopback address.
- **Non-loopback bind** (`0.0.0.0`, as the Docker images use) — Host validation is **off**, because the correct hostname is whatever your reverse proxy fronts the server with. Set `MCP_ALLOWED_HOSTS` explicitly when you expose the server beyond the container network.

### MCP protocol versions

The server uses the official MCP v2 `createMcpHandler` with the Hono adapter. It serves the 2026-07-28 protocol per request and also accepts legacy 2025-era stateless traffic by default. There is no RenkonOS process-local session registry; the SDK owns protocol compatibility and per-request lifecycle. v2 clients can opt into automatic `server/discover` negotiation, while older clients continue using the legacy handshake.

Serving is per request, so the workspace comes from `X-Workspace-Id` on every request (falling back to `RENKONOS_DEFAULT_WORKSPACE_ID`), and one `McpServer` — the whole tool registry — is built per request. The service graph behind it is constructed once at startup and shared, so the per-request cost is registry construction only; watch it if `/mcp` ever becomes a hot path.

Transport-level rejections (401/403/404/405/429/500) are returned as JSON-RPC error responses with a null `id`, not plain text.

### Rate limiting

`/mcp` is rate limited per caller — a token bucket keyed by API-key fingerprint and workspace, so one client cannot starve another. The budget is `MCP_RATE_LIMIT_RPM` requests per minute (default 120); set it to `0` to disable. Exceeding it returns `429` with a `Retry-After` header. On Streamable HTTP each JSON-RPC message is its own POST, so this bounds tool invocations as the spec requires.

## Tool surface

Every tool publishes an `outputSchema`, and results carry both `structuredContent` (validated against that schema) and the same payload as JSON text for clients that ignore structured results.

Tools advertise standard MCP hints so the host's approval UX can gate them: `readOnlyHint`, `destructiveHint`, plus `idempotentHint` on repeatable writes (`artifact_upsert`, the `*_forget` tools) and `openWorldHint` on the tools that reach the public internet (`web_search`, `web_fetch`, `browser_run`, `artifact_ingest_web`, `artifact_ingest_repo`, `artifact_ingest_git_repo`).

**Cancellation.** Dropping a call's stream aborts the tool. The queued-ingestion tools notice and cancel the job they were waiting on rather than leaving it to run.

**Progress.** Send a `progressToken` with a call and the queued-ingestion tools emit `notifications/progress` while they wait for the worker, reporting elapsed seconds against their deadline.

**`health_check`** probes the database and the model catalog and reports `healthy` or `degraded` with a per-dependency breakdown. It no longer answers "healthy" unconditionally.

Note on prompt injection: the dashboard agent gates mutating tools behind a per-turn check that refuses writes once retrieved content has entered the turn. MCP has no turn for such a gate to scope to — the host owns the loop — so this server advertises `destructiveHint` and relies on the host to prompt.

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `RENKONOS_HOME` | Base directory for settings and local storage. | `~/.renkonos` |
| `RENKONOS_DEFAULT_WORKSPACE_ID` | Default workspace UUID for MCP operations. | `00000000-0000-4000-8000-000000000001` |
| `DATABASE_URL` | Postgres connection string. | `postgres://postgres:postgres@localhost:5432/postgres` |
| `TRANSPORT` | MCP transport mode (`stdio` or `sse`). | `stdio` |
| `RENKONOS_PORT` | Port for Streamable HTTP transport. | `4861` |
| `RENKONOS_API_KEY` | Required for non-stdio transport authentication unless `RENKONOS_ALLOW_UNAUTH=1`. | None |
| `RENKONOS_ALLOW_UNAUTH` | Local-only escape hatch to disable API key enforcement for non-stdio transports. | `0` |
| `MCP_BIND_HOST` | Bind host for Streamable HTTP transport. | `127.0.0.1` |
| `MCP_ALLOWED_ORIGINS` | Comma-separated browser origin allowlist, applied to all routes. | `http://localhost,http://127.0.0.1` |
| `MCP_ALLOWED_HOSTS` | Comma-separated `Host` header allowlist. Unset means loopback-only on a loopback bind, unenforced otherwise. | Bind-dependent (see above) |
| `MCP_RATE_LIMIT_RPM` | Per-caller requests per minute against `/mcp`. `0` disables. | `120` |
| `RENKONOS_LOG_LEVEL` | Runtime log level override (`fatal` to `silent`). | `info` |

## Stdio troubleshooting

MCP stdio transports require **stdout to carry only JSON-RPC**. If the client reports
`Unexpected token` or `is not valid JSON` errors containing ANSI color codes and fields
like `traceId` / `tool` / `duration`, the server was writing logs to stdout.

RenkonOS routes all structured logs to **stderr**. If you run a custom build or an older
binary that still logs to stdout, set `RENKONOS_LOG_LEVEL=warn` (or `silent`) in the MCP
server `env` block as a workaround until you upgrade.

## Graceful Shutdown
The server handles `SIGINT` and `SIGTERM` signals for graceful shutdown, ensuring database connections are closed properly when the parent process terminates.
