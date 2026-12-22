import { isErr } from "@onrails/result";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { cancelLiveRun } from "~/server/agent/live-runs";
import {
  defaultRouteServices,
  type RouteServices,
} from "~/server/agent/route-services";
import { json, parseJsonBody } from "~/server/http";

const CancelBodySchema = z.object({ threadId: z.string(), runId: z.string() });

type RouteHandlerCtx = { request: Request };

/** Stop. Closing the connection does not end a run, so this request does. */
export const createChatCancelHandler = (
  services: Pick<RouteServices, "getSessionUserId">,
) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { error: "unauthenticated" });
    }
    const body = await parseJsonBody(request, CancelBodySchema);
    if (isErr(body)) return body.error;
    const { threadId, runId } = body.value;
    return json(200, { canceled: cancelLiveRun(threadId, runId) });
  };

export const Route = createFileRoute("/api/chat/cancel")({
  server: { handlers: { POST: createChatCancelHandler(defaultRouteServices) } },
});
