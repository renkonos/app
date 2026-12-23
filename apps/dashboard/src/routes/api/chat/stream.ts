import { match as matchPattern } from "@onrails/pattern";
import { fromPromise, isErr, match } from "@onrails/result";
import { logger } from "@renkonos/core";
import {
  chatParamsFromRequestBody,
  memoryStream,
  resumeServerSentEventsResponse,
  type StreamChunk,
  toServerSentEventsResponse,
  type UIMessage,
} from "@tanstack/ai";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { RUN_ACCEPTED } from "~/features/chat/chat-tab-sync";
import { dtosToUIMessages } from "~/features/chat/message-mapping";
import {
  type LiveRun,
  liveRunId,
  RUN_INTERRUPTED,
  startLiveRun,
} from "~/server/agent/live-runs";
import {
  defaultRouteServices,
  type RouteServices,
} from "~/server/agent/route-services";
import { withHeartbeat } from "~/server/agent/sse-heartbeat";
import {
  TURN_CANCELED_ERROR,
  TURN_INTERRUPTED_ERROR,
} from "~/server/agent/turn-outcome";
import { json, parseJsonBody } from "~/server/http";

/** What the chat client sends next to the AG-UI run input. */
const ForwardedPropsSchema = z.object({ workspaceId: z.string() });

const HydrateQuerySchema = z.object({
  threadId: z.uuid(),
  workspaceId: z.string(),
});

const invalidBody = (expected: string): Response =>
  json(400, { error: "invalid_body", expected });

type RouteHandlerCtx = {
  request: Request;
};

const stoppedChunk = ({ reason }: AbortSignal): StreamChunk =>
  ({
    type: "RUN_ERROR",
    message:
      reason === RUN_INTERRUPTED ? TURN_INTERRUPTED_ERROR : TURN_CANCELED_ERROR,
    timestamp: Date.now(),
  }) as StreamChunk;

/**
 * The turn's chunks, holding the conversation until the run ends.
 *
 * The first chunk goes out before the model answers. A client gives up on
 * joining a run that sends nothing for 2 s, and a cold local model takes longer.
 */
async function* holdRun(
  run: LiveRun,
  stream: AsyncIterable<StreamChunk>,
): AsyncGenerator<StreamChunk> {
  try {
    yield {
      type: "CUSTOM",
      name: RUN_ACCEPTED,
      value: null,
      timestamp: Date.now(),
    } as StreamChunk;
    for await (const chunk of stream) {
      // The row is saved by now. The client can send again as soon as it reads
      // this chunk, so the conversation has to be free before that.
      if (chunk.type === "RUN_FINISHED" || chunk.type === "RUN_ERROR") {
        run.release();
      }
      yield chunk;
    }
    // A stopped turn ends without a last chunk. The tab that pressed Stop is
    // gone by now; another tab in the run would take this for a lost stream.
    if (run.signal.aborted) yield stoppedChunk(run.signal);
  } finally {
    run.release();
  }
}

/** The rest of a run from its log, or `null` when the request names no offset. */
const resumeFromLog = (request: Request): Response | null => {
  const log = memoryStream(request);
  return log.resumeFrom() === null
    ? null
    : withHeartbeat(resumeServerSentEventsResponse({ adapter: log }));
};

const streamRun = (
  run: LiveRun,
  stream: AsyncIterable<StreamChunk>,
): Response =>
  withHeartbeat(
    toServerSentEventsResponse(holdRun(run, stream), {
      durability: {
        adapter: memoryStream({ runId: run.runId }),
        // The log is in memory, so a batch would only delay the text.
        batchWaitMs: 0,
      },
    }),
  );

/** Runs the turn, and frees the conversation when it does not start. */
const startTurn = async (
  run: LiveRun,
  runTurn: () => ReturnType<RouteServices["runAgentTurn"]>,
) => {
  try {
    const turn = await runTurn();
    if (isErr(turn)) run.release();
    return turn;
  } catch (error) {
    run.release();
    throw error;
  }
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
    // A dropped client reconnects with the same POST plus its last offset. It
    // must read the log: running the turn again would answer twice.
    const resumed = resumeFromLog(request);
    if (resumed) return resumed;
    const body = await parseJsonBody(request, z.unknown());
    if (isErr(body)) return body.error;
    const params = await fromPromise(
      chatParamsFromRequestBody(body.value),
      (error) =>
        invalidBody(error instanceof Error ? error.message : String(error)),
    );
    if (isErr(params)) return params.error;
    const { threadId, messages, runId, parentRunId, resume } = params.value;
    const props = ForwardedPropsSchema.safeParse(params.value.forwardedProps);
    if (!props.success) return invalidBody(z.prettifyError(props.error));
    const { workspaceId } = props.data;

    logger.info(
      {
        conversationId: threadId,
        workspaceId,
        messageCount: messages.length,
      },
      "api.chat.stream invoked",
    );

    // The run outlives this request: only Stop or a server stop ends it.
    const run = startLiveRun(threadId, runId);
    if (!run) return json(409, { error: "turn_in_progress" });

    const turn = await startTurn(run, () =>
      services.runAgentTurn({
        conversationId: threadId,
        workspaceId,
        uiMessages: messages,
        resume,
        runId,
        parentRunId,
        signal: run.signal,
      }),
    );

    return match(
      turn,
      ({ stream }) => streamRun(run, stream),
      // `no_completion_model` is an expected settings-driven state, not a
      // server fault — service-unavailable, not a 500. A row that could not
      // be persisted *is* a server fault, and must not read as "configure
      // something and retry".
      (error) =>
        matchPattern(error.kind)
          .returnType<Response>()
          .with("no_completion_model", () =>
            json(503, { error: error.kind, message: error.message }),
          )
          .with("turn_not_persisted", () =>
            json(500, { error: error.kind, message: error.message }),
          )
          .exhaustive(),
    );
  };

/**
 * Marks a saved message as not part of the live run. Nothing is saved while a
 * run streams, so what a row holds came before it: the tool card of a turn that
 * paused for approval. Without the mark the client drops that card on joining.
 */
const asEarlierRun = (message: UIMessage): UIMessage => ({
  ...message,
  metadata: {
    ...(message.metadata ?? {}),
    tanstack: { run: { id: "saved" } },
  },
});

/**
 * Builds the GET handler: with an offset it replays a run and follows it, and
 * with a `threadId` it returns the saved conversation plus the run in progress.
 */
export const createChatHydrateHandler = (services: RouteServices) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { error: "unauthenticated" });
    }
    const resumed = resumeFromLog(request);
    if (resumed) return resumed;
    const query = HydrateQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!query.success) return invalidBody(z.prettifyError(query.error));
    const { threadId, workspaceId } = query.data;
    // Read before the rows: a run that ends in between is then replayed from
    // its log, and not missed.
    const runId = liveRunId(threadId);
    const { conversationRepo } = await services.getDashboardServices();
    return match(
      await conversationRepo.getWithMessages(threadId, workspaceId),
      (conversation) => {
        const messages = dtosToUIMessages(conversation?.messages ?? []);
        return json(200, {
          messages: runId ? messages.map(asEarlierRun) : messages,
          activeRun: conversation && runId ? { runId } : null,
        });
      },
      (error) => json(500, { error: error.message }),
    );
  };

export const Route = createFileRoute("/api/chat/stream")({
  server: {
    handlers: {
      GET: createChatHydrateHandler(defaultRouteServices),
      POST: createChatStreamHandler(defaultRouteServices),
    },
  },
});
