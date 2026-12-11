import { isErr, match } from "@onrails/result";
import { logger } from "@renkonos/core";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  defaultRouteServices,
  type RouteServices,
} from "~/server/agent/route-services";
import { json, parseJsonBody } from "~/server/http";

const ApproveBodySchema = z.object({
  conversationId: z.string(),
  workspaceId: z.string(),
  /**
   * SDK-generated approval id from the `tool-approval-request` UI part. NOT
   * our server-side `assistantMessageId` — the client never sees that. The
   * route resolves the current `awaiting_approval` row by `(conversationId,
   * workspaceId)` and uses `approvalId` only for telemetry.
   */
  approvalId: z.string(),
  approved: z.boolean(),
});

type RouteHandlerCtx = {
  request: Request;
};

/**
 * Records a HITL approval decision for a paused mutating tool call.
 *
 * Why this is durability-only (not a runtime resume): the AI SDK v6 model
 * is request-scoped — the client receives an `approval-requested` part,
 * collects user input, and re-POSTs `/api/chat/stream` with the
 * `approval-responded` part baked into the messages array. The SDK
 * resumes from there and either invokes `tool.execute` (approved) or
 * surfaces a `tool-output-denied` part (rejected).
 *
 * What this route does: flips `messages.status` from
 * `awaiting_approval` to `pending` (approved) or `rejected`, so a refresh
 * before the client re-posts can rebuild the approval card from the row.
 *
 * Built via the `RouteServices` factory pattern: production wires
 * `defaultRouteServices`; tests pass a fake.
 */
export const createChatApproveHandler = (services: RouteServices) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { error: "unauthenticated" });
    }
    const parsed = await parseJsonBody(request, ApproveBodySchema);
    if (isErr(parsed)) return parsed.error;
    const body = parsed.value;

    const { conversationRepo } = await services.getDashboardServices();
    const result = await conversationRepo.resolveCurrentAwaitingApproval({
      conversationId: body.conversationId,
      workspaceId: body.workspaceId,
      approvalId: body.approvalId,
      approved: body.approved,
    });

    return match(
      result,
      (message) => {
        logger.info(
          {
            conversationId: body.conversationId,
            approvalId: body.approvalId,
            messageId: message.id,
            approved: body.approved,
          },
          "api.chat.approve recorded",
        );
        return json(200, {
          ok: true,
          messageId: message.id,
          status: message.status,
        });
      },
      (err) => {
        logger.warn(
          { err: err.message, body: { ...body } },
          "api.chat.approve failed",
        );
        // No pending pause is client state drift (a double-click, a stale tab,
        // a resume that already landed), not a server fault — 409 lets the
        // client resync instead of surfacing a fake outage.
        const conflict = err.message.includes("no awaiting_approval row");
        return conflict
          ? json(409, { ok: false, error: "no_pending_approval" })
          : json(500, { ok: false, error: err.message });
      },
    );
  };

export const Route = createFileRoute("/api/chat/approve")({
  server: {
    handlers: {
      POST: createChatApproveHandler(defaultRouteServices),
    },
  },
});
