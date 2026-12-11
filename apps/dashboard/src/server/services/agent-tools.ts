import { sharedTools } from "@renkonos/agent-tools";
import { createServerFn } from "@tanstack/react-start";
import { CHAT_TOOL_NAMES } from "~/server/agent/tool-name";
import { authMiddleware } from "~/server/middleware/session";

/**
 * The chat agent's tool surface, summarized for the settings UI.
 *
 * Resolved server-side because `sharedTools` is the registry of executors —
 * importing it from a component drags `@renkonos/storage` (and `bun:sql`) into
 * the browser bundle. Only names and one-line summaries cross the wire.
 */
export type AgentToolSummary = {
  name: string;
  summary: string;
};

/** First sentence of the description; the full text is written for a model. */
const summarize = (description: string): string => {
  const [first] = description.split(/(?<=\.)\s/);
  return first ?? description;
};

export const listAgentTools = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(
    async (): Promise<AgentToolSummary[]> =>
      CHAT_TOOL_NAMES.map((name) => ({
        name,
        summary: summarize(sharedTools[name].description),
      })),
  );
