import { match as matchPattern } from "@onrails/pattern";
import { isErr, match } from "@onrails/result";
import { logger } from "@renkonos/core";
import { createFileRoute } from "@tanstack/react-router";
import { safeValidateUIMessages } from "ai";
import { z } from "zod";
import {
  defaultRouteServices,
  type RouteServices,
} from "~/server/agent/route-services";
import { toMessageUsage } from "~/server/agent/turn";
import { json, parseJsonBody } from "~/server/http";

const ChatStreamBodySchema = z.object({
  conversationId: z.string(),
  workspaceId: z.string(),
  // Structural envelope only; the UIMessage shape (id/role/parts) is
  // validated separately via the AI SDK's own validator below.
  messages: z.array(z.unknown()),
});

type RouteHandlerCtx = {
  request: Request;
};

/**
 * Builds the POST handler for `/api/chat/stream` with the given
 * route-services. Production wires `defaultRouteServices` (real
 * `runAgentTurn`); tests pass a fake `RouteServices` and call the
 * returned function directly.
 */
export const createChatStreamHandler = (services: RouteServices) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { error: "unauthenticated" });
    }
    const body = await parseJsonBody(request, ChatStreamBodySchema);
    if (isErr(body)) return body.error;
    const { conversationId, workspaceId } = body.value;

    const validated = await safeValidateUIMessages({
      messages: body.value.messages,
    });
    if (!validated.success) {
      return json(400, {
        error: "invalid_body",
        expected: validated.error.message,
      });
    }
    const messages = validated.data;

    logger.info(
      { conversationId, workspaceId, messageCount: messages.length },
      "api.chat.stream invoked",
    );

    const turn = await services.runAgentTurn({
      conversationId,
      workspaceId,
      uiMessages: messages,
      signal: request.signal,
    });

    return match(
      turn,
      ({ stream, model }) =>
        stream.toUIMessageStreamResponse({
          // Attach metadata to the assistant UIMessage so the live client
          // sees the same values later hydrated from the persisted row.
          // Model attribution goes out on `start` (visible while streaming);
          // token usage on `finish`. The SDK merges the two objects into the
          // message's metadata bag. `contextLength` is served by
          // `getAgentModelInfo`, not per-chunk, hence null here.
          messageMetadata: ({ part }) => {
            if (part.type === "start") return model ? { model } : undefined;
            if (part.type === "finish") {
              return { usage: toMessageUsage(part.totalUsage, null) };
            }
            return undefined;
          },
        }),
      // `no_completion_model` / `unsupported_provider` are expected
      // settings-driven states, not a
      // server fault — service-unavailable, not a 500. A row that could not
      // be persisted *is* a server fault, and must not read as "configure
      // something and retry".
      (error) =>
        matchPattern(error.kind)
          .returnType<Response>()
          .withOneOf(["no_completion_model", "unsupported_provider"], () =>
            json(503, { error: error.kind, message: error.message }),
          )
          .with("turn_not_persisted", () =>
            json(500, { error: error.kind, message: error.message }),
          )
          .exhaustive(),
    );
  };

export const Route = createFileRoute("/api/chat/stream")({
  server: {
    handlers: {
      POST: createChatStreamHandler(defaultRouteServices),
    },
  },
});
