import type { Client, Tool } from "@modelcontextprotocol/client";
import type { ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";

async function collectTools(client: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const result = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...result.tools);
    cursor = result.nextCursor;
  } while (cursor);
  return tools;
}

/** Lists every tool a server exposes, following pagination cursors. */
export const listAllTools = (client: Client): ResultAsync<Tool[], Error> =>
  tryAsync(collectTools(client));
