import { createFileRoute } from "@tanstack/react-router";
import { getDashboardServices } from "~/server/agent/services";
import { renderLlmsTxt } from "~/server/llms-txt";

/**
 * Public integration doc for agents wiring RenkonOS up as an MCP server
 * (llmstxt.org convention). Unauthenticated by design: it describes the
 * tool surface, never workspace data.
 */
type RouteHandlerCtx = { request: Request };

export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: async ({ request }: RouteHandlerCtx) => {
        const { settings } = await getDashboardServices();
        const body = renderLlmsTxt({
          host: new URL(request.url).hostname,
          mcpPort: settings.mcpPort,
        });
        return new Response(body, {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      },
    },
  },
});
