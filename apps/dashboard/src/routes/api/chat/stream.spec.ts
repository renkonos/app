import { beforeEach, describe, expect, it, mock } from "bun:test";
import { ok, okAsync } from "@onrails/result";
import type { RouteServices } from "~/server/agent/route-services";
import type { DashboardServices } from "~/server/agent/services";
import { createChatApproveHandler } from "./approve";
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

const stubTurnRunner = mock(async () =>
  ok({
    stream: {
      toUIMessageStreamResponse: () =>
        new Response(
          `data: {"type":"text-delta","id":"t1","delta":"ack"}\n\n`,
          {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          },
        ),
    },
    model: { provider: "ollama" as const, modelId: "qwen3:8b" },
  }),
);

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
        body: JSON.stringify({
          conversationId: crypto.randomUUID(),
          workspaceId: "default",
          messages: [
            { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
          ],
        }),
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
        body: JSON.stringify({
          conversationId: crypto.randomUUID(),
          workspaceId: "default",
          messages: [
            { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
          ],
        }),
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
        body: JSON.stringify({
          conversationId: crypto.randomUUID(),
          workspaceId: "default",
          messages: [
            { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
          ],
        }),
      }),
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("turn_not_persisted");
  });

  it("returns a UI message stream response on a valid request", async () => {
    const handler = createChatStreamHandler(testRouteServices);
    const res = await handler({
      request: new Request("http://localhost/api/chat/stream", {
        method: "POST",
        body: JSON.stringify({
          conversationId: crypto.randomUUID(),
          workspaceId: "default",
          messages: [
            {
              id: "u1",
              role: "user",
              parts: [{ type: "text", text: "hi" }],
            },
          ],
        }),
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(stubTurnRunner).toHaveBeenCalledTimes(1);

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    const decoder = new TextDecoder();
    let buf = "";
    if (reader) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value);
        if (buf.includes("text-delta")) break;
      }
    }
    expect(buf).toContain("text-delta");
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
