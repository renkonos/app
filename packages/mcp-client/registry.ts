import { Client } from "@modelcontextprotocol/client";
import type { ResultAsync } from "@onrails/result";
import type { McpClientConfig } from "@renkonos/core";
import { tryAsync } from "@renkonos/core";
import { buildTransport } from "./transport";

/**
 * Lazy-connect, process-lifetime cache of MCP client connections, keyed by
 * config id. Stdio cold-connect is ~37s (bunx package resolution) and warm
 * connect still ~600ms (spike-measured against the shadcn MCP server), so
 * connections must survive across tool calls within a process rather than
 * being re-established per call. Mirrors the module-scope cache + reset
 * export idiom already used by `getDashboardServices`/
 * `resetDashboardServicesCache` (no `globalThis` singletons elsewhere in the
 * codebase).
 */
const connections = new Map<string, Promise<Client>>();

async function connect(
  clientId: string,
  config: McpClientConfig,
): Promise<Client> {
  const transport = buildTransport(config);
  const client = new Client(
    { name: `renkonos-${clientId}`, version: "0.1.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(transport);
  return client;
}

/** Returns the cached connection for `clientId`, connecting lazily on first use. */
export function getMcpClient(
  clientId: string,
  config: McpClientConfig,
): ResultAsync<Client, Error> {
  let promise = connections.get(clientId);
  if (!promise) {
    promise = connect(clientId, config);
    connections.set(clientId, promise);
    // A failed connect must not poison the cache — evict so the next call retries.
    promise.catch(() => connections.delete(clientId));
  }
  return tryAsync(promise);
}

/** Closes every cached connection. Call on process shutdown. */
export async function closeAllMcpClients(): Promise<void> {
  const settled = await Promise.allSettled(connections.values());
  connections.clear();
  await Promise.allSettled(
    settled.map((r) =>
      r.status === "fulfilled" ? r.value.close() : undefined,
    ),
  );
}

/** Test-only: forces reconnection on the next `getMcpClient` call. */
export function resetMcpClientRegistry(): void {
  connections.clear();
}
