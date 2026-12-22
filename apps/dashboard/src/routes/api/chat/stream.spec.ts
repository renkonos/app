import { beforeEach, describe, expect, it, mock } from "bun:test";
import { ok, okAsync } from "@onrails/result";
import type { StreamChunk } from "@tanstack/ai";
import { liveRunId, startLiveRun } from "~/server/agent/live-runs";
import type { RouteServices } from "~/server/agent/route-services";
import type { DashboardServices } from "~/server/agent/services";
import type { RunAgentTurnOptions } from "~/server/agent/turn";
import { createChatApproveHandler } from "./approve";
import { createChatCancelHandler } from "./cancel";
import { createChatStreamHandler } from "./stream";

const search = mock(() => okAsync([]));
const appendMessage = mock(() => okAsync({ id: "stub", position: 1 }));
const finalizeAssistant = mock(() => okAsync({ id: "stub" }));
const markFailed = mock(() => okAsync(undefined));
const markAwaitingApproval = mock(() => okAsync(undefined));
const setTitle = mock(() => okAsync({ id: "stub", title: "stub" }));
const findById = mock(() => okAsync(null));
const resolveApproval = mock(() => okAsync({ id: "stub", status: "pending" }));
const resolveCurrentAwaitingApproval = mock(() =>
  okAsync({ id: "stub", status: "pending" }),
);

async function buildDashboardServices(): Promise<DashboardServices> {
  const { SettingsSchema } = await import("@renkonos/core");
  // biome-ignore lint/suspicious/noExplicitAny: most repos/services are stubs that aren't exercised by these route tests
  const stub = {} as any;
  // biome-ignore lint/suspicious/noExplicitAny: only the methods asserted below are populated
  const searchService = { search } as any;
  const conversationRepo = {
    appendMessage,
    finalizeAssistant,
    markFailed,
    markAwaitingApproval,
    setTitle,
    findById,
    resolveApproval,
    resolveCurrentAwaitingApproval,
    // biome-ignore lint/suspicious/noExplicitAny: only the methods asserted below are populated
  } as any;
  return {
    settings: SettingsSchema.parse({
      agent: { maxIterations: 1, confirmMutations: false },
    }),
    inference: stub,
    apiKeyRepo: stub,
    artifactRepo: stub,
    chunkRepo: stub,
    embeddingRepo: stub,
    entityRepo: stub,
    relationRepo: stub,
    ingestionJobRepo: stub,
    eventRepo: stub,
    conversationRepo,
    llmModelRepo: stub,
    queryTraceRepo: stub,
    podcastEpisodeRepo: stub,
    ingestionService: stub,
    searchService,
    extractionService: stub,
    graphService: stub,
    resolutionService: stub,
    toolServices: {
      ingestionService: stub,
      ingestionJobRepo: stub,
      artifactRepo: stub,
      chunkRepo: stub,
      searchService,
      extractionService: stub,
      graphService: stub,
      resolutionService: stub,
      entityRepo: stub,
      workspaceRepo: stub,
      workspaceDriftRepo: stub,
      llmModelRepo: stub,
      evalRunRepo: stub,
      settings: stub,
    },
  };
}

async function* ackStream() {
  yield {
    type: "TEXT_MESSAGE_CONTENT",
    messageId: "m1",
    delta: "ack",
  } as StreamChunk;
}

const stubTurnRunner = mock(async (_opts: RunAgentTurnOptions) =>
  ok({ stream: ackStream() }),
);

/** The AG-UI body the chat client posts. */
const chatBody = (overrides: object = {}) =>
  JSON.stringify({
    threadId: crypto.randomUUID(),
    runId: "run-1",
    messages: [
      {
        id: "u1",
        role: "user",
        content: "hi",
        parts: [{ type: "text", content: "hi" }],
      },
    ],
    tools: [],
    context: [],
    state: {},
    forwardedProps: { workspaceId: "default" },
    ...overrides,
  });

let testRouteServices: RouteServices;
beforeEach(async () => {
  search.mockClear();
  appendMessage.mockClear();
  finalizeAssistant.mockClear();
  markFailed.mockClear();
  markAwaitingApproval.mockClear();
  setTitle.mockClear();
  findById.mockClear();
  resolveApproval.mockClear();
  resolveCurrentAwaitingApproval.mockClear();
  stubTurnRunner.mockClear();
  const services = await buildDashboardServices();
  testRouteServices = {
    runAgentTurn: stubTurnRunner as never,
    getDashboardServices: async () => services,
    getSessionUserId: async () => "test-user",
  };
});

describe("/api/chat/stream POST", () => {
  it("rejects invalid JSON with HTTP 400", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: "not-json",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_json");
  });

  it("rejects malformed body with HTTP 400", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: JSON.stringify({ conversationId: "x" }),
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_body");
  });

  it("rejects requests without a session with HTTP 401", async () => {
    const handler = createChatStreamHandler({
      ...testRouteServices,
      getSessionUserId: async () => null,
    });
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: chatBody(),
      }),
    });
    expect(res.status).toBe(401);
    expect(stubTurnRunner).not.toHaveBeenCalled();
  });

  it("maps an unresolved-model turn error to a 503 JSON envelope", async () => {
    const { err } = await import("@onrails/result");
    const failingRunner = mock(async () =>
      err({
        kind: "no_completion_model" as const,
        provider: "ollama" as const,
        message: "agent: no completion model resolved",
      }),
    );
    const handler = createChatStreamHandler({
      ...testRouteServices,
      runAgentTurn: failingRunner as never,
    });
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: chatBody(),
      }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("no_completion_model");
    expect(body.message).toMatch(/no completion model/);
  });

  it("maps an unpersisted-turn error to a 500 JSON envelope", async () => {
    const { err } = await import("@onrails/result");
    // Distinct from 503: nothing about the config is wrong, so telling the
    // operator to configure a model and retry would send them the wrong way.
    const failingRunner = mock(async () =>
      err({
        kind: "turn_not_persisted" as const,
        message: "Could not persist the assistant placeholder",
      }),
    );
    const handler = createChatStreamHandler({
      ...testRouteServices,
      runAgentTurn: failingRunner as never,
    });
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: chatBody(),
      }),
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("turn_not_persisted");
  });

  it("streams the turn on a valid request", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: chatBody(),
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(stubTurnRunner).toHaveBeenCalledTimes(1);

    expect(await res.text()).toContain('"delta":"ack"');
  });

  it("rejects a body without a workspace with HTTP 400", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: chatBody({ forwardedProps: {} }),
      }),
    });
    expect(res.status).toBe(400);
    expect(stubTurnRunner).not.toHaveBeenCalled();
  });

  it("keeps the turn running when the client goes away", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: chatBody(),
      }),
    });
    await res.body?.cancel();
    expect(stubTurnRunner.mock.calls[0]?.[0].signal?.aborted).toBe(false);
  });

  it("answers a reconnect from the log and does not run the turn again", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const post = (headers: Record<string, string>) =>
      handler({
        request: new Request("http://localhost/api/chat/stream", {
          method: "POST",
          headers,
          body: chatBody({ runId: "run-reconnect" }),
        }),
      });
    const first = await (await post({})).text();
    const offset = first.match(/^id: (.+)$/m)?.[1] ?? "";
    const rest = await (await post({ "last-event-id": offset })).text();
    expect(rest).toContain('"delta":"ack"');
    expect(stubTurnRunner).toHaveBeenCalledTimes(1);
  });

  it("refuses a second run in a conversation that is answering", async () => {
    const threadId = crypto.randomUUID();
    const live = startLiveRun(threadId, "run-other-tab");
    const handler = createChatStreamHandler(testRouteServices);
    const post = () =>
      handler({
        request: new Request("http://localhost/api/chat/stream", {
          method: "POST",
          body: chatBody({ threadId, runId: crypto.randomUUID() }),
        }),
      });
    expect((await post()).status).toBe(409);
    expect(stubTurnRunner).not.toHaveBeenCalled();
    live?.release();
    expect((await post()).status).toBe(200);
  });

  it("frees the conversation when the turn does not start", async () => {
    const threadId = crypto.randomUUID();
    const handler = createChatStreamHandler({
      ...testRouteServices,
      runAgentTurn: () => Promise.reject(new Error("boom")),
    });
    await expect(
      handler({
        request: new Request("http://localhost/api/chat/stream", {
          method: "POST",
          body: chatBody({ threadId }),
        }),
      }),
    ).rejects.toThrow("boom");
    expect(liveRunId(threadId)).toBeNull();
  });
});

describe("/api/chat/cancel POST", () => {
  const cancel = (body: object) =>
    createChatCancelHandler(testRouteServices)({
      request: new Request("http://localhost/api/chat/cancel", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    });

  it("stops the named run and leaves a newer one alone", async () => {
    const threadId = crypto.randomUUID();
    const run = startLiveRun(threadId, "new");
    await cancel({ threadId, runId: "old" });
    expect(run?.signal.aborted).toBe(false);
    expect(await (await cancel({ threadId, runId: "new" })).json()).toEqual({
      canceled: true,
    });
    expect(run?.signal.aborted).toBe(true);
  });

  it("needs a session", async () => {
    const res = await createChatCancelHandler({
      getSessionUserId: async () => null,
    })({
      request: new Request("http://localhost/api/chat/cancel", {
        method: "POST",
        body: "{}",
      }),
    });
    expect(res.status).toBe(401);
  });
});

describe("/api/chat/approve POST", () => {
  it("rejects invalid body with HTTP 400", async () => {
    const handler = createChatApproveHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/approve", {
        method: "POST",
        body: JSON.stringify({ conversationId: "x" }),
      }),
    });
    expect(res.status).toBe(400);
  });

  it("flips status via the conversation repository on a valid request", async () => {
    const handler = createChatApproveHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/approve", {
        method: "POST",
        body: JSON.stringify({
          conversationId: crypto.randomUUID(),
          workspaceId: "default",
          approvalId: crypto.randomUUID(),
          approved: true,
        }),
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; status: string };
    expect(body.ok).toBe(true);
    expect(body.status).toBe("pending");
    expect(resolveCurrentAwaitingApproval).toHaveBeenCalledTimes(1);
  });
});
