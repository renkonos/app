import { createFileRoute } from "@tanstack/react-router";
import { getDashboardServices } from "~/server/agent/services";
import { renderLlmsFullTxt } from "~/server/llms-txt";

/** Full MCP tool reference companion to /llms.txt — see that route's note. */
type RouteHandlerCtx = { request: Request };

export const Route = createFileRoute("/llms-full.txt")({
  server: {
    handlers: {
      GET: async ({ request }: RouteHandlerCtx) => {
        const { settings } = await getDashboardServices();
        const body = renderLlmsFullTxt({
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
