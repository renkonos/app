import { describe, expect, it, mock } from "bun:test";
import type {
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";
import { isErr, okAsync } from "@onrails/result";
import type { AgentToolServices } from "@renkonos/agent-tools";
import { DEFAULT_WORKSPACE_ID, SettingsSchema } from "@renkonos/core";
import type {
  ExtractionService,
  GraphService,
  ResolutionService,
} from "@renkonos/graph";
import type { IngestionService } from "@renkonos/ingestion";
import type { SearchService } from "@renkonos/search";
import type {
  ArtifactRepository,
  ChunkRepository,
  ConversationRepository,
  EntityRepository,
  IngestionJobRepository,
  LlmModelRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import { consumeStream, simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";

class FakeClient {
  async connect(): Promise<void> {}
  async listTools(): Promise<{ tools: unknown[] }> {
    return {
      tools: [{ name: "remote_tool", description: "a remote tool" }],
    };
  }
  async callTool(): Promise<unknown> {
    return { content: [{ type: "text", text: "remote result" }] };
  }
  async close(): Promise<void> {}
}

// `mock.module` is process-global and outlives this file, so the stub spreads
// the real namespace and overrides only `Client`. A hand-listed subset would
// break an unrelated spec that imports an export the subset omits.
const realClientModule = await import("@modelcontextprotocol/client");
mock.module("@modelcontextprotocol/client", () => ({
  ...realClientModule,
  Client: FakeClient,
}));

// Loaded dynamically, after the mock is registered, so `turn.ts`'s
// transitive `@renkonos/mcp-client` -> `Client` import resolves to the fake.
const { runAgentTurn } = await import("./turn");
type AgentTurnDeps = import("./turn").AgentTurnDeps;

const fakeUsage: LanguageModelV3Usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const finishPart = (
  unified: LanguageModelV3FinishReason["unified"],
): LanguageModelV3StreamPart => ({
  type: "finish",
  usage: fakeUsage,
  finishReason: { unified, raw: unified },
});

const makeStubServices = (): AgentToolServices => ({
  ingestionService: {} as IngestionService,
  ingestionJobRepo: {} as IngestionJobRepository,
  artifactRepo: {
    distinctTypes: mock(() => okAsync([] as string[])),
  } as unknown as ArtifactRepository,
  chunkRepo: {} as ChunkRepository,
  searchService: {
    search: mock(() => okAsync([])),
  } as unknown as SearchService,
  extractionService: {} as ExtractionService,
  graphService: {} as GraphService,
  resolutionService: {} as ResolutionService,
  entityRepo: {} as EntityRepository,
  workspaceRepo: {
    findById: mock(() => okAsync(null)),
  } as unknown as WorkspaceRepository,
  workspaceDriftRepo: {} as AgentToolServices["workspaceDriftRepo"],
  llmModelRepo: {} as AgentToolServices["llmModelRepo"],
  evalRunRepo: {} as AgentToolServices["evalRunRepo"],
  settings: SettingsSchema.parse({}),
});

const makeStubRepo = (): ConversationRepository =>
  ({
    appendMessage: mock(() => okAsync({ id: "stub", position: 1 })),
    finalizeAssistant: mock(() => okAsync({ id: "stub" })),
    markFailed: mock(() => okAsync(undefined)),
    markAwaitingApproval: mock(() => okAsync(undefined)),
    setTitle: mock(() => okAsync({ id: "stub", title: "stub" })),
    findById: mock(() => okAsync(null)),
    getWithMessages: mock(() => okAsync(null)),
  }) as unknown as ConversationRepository;

describe("runAgentTurn: remote MCP tool calls", () => {
  it("classifies a dynamicTool()-bound MCP call as a dynamicToolCall and persists it", async () => {
    const settings = SettingsSchema.parse({
      agent: { maxIterations: 2, confirmMutations: false },
      mcpClients: {
        mcp1: {
          transport: "stdio",
          command: "true",
          args: [],
          allowWrites: ["remote_tool"],
        },
      },
    });

    let callCount = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => {
        callCount += 1;
        return callCount === 1
          ? {
              stream: simulateReadableStream<LanguageModelV3StreamPart>({
                chunks: [
                  { type: "stream-start", warnings: [] },
                  {
                    type: "tool-input-start",
                    id: "call-1",
                    toolName: "mcp__mcp1__remote_tool",
                  },
                  {
                    type: "tool-call",
                    toolCallId: "call-1",
                    toolName: "mcp__mcp1__remote_tool",
                    input: "{}",
                  },
                  finishPart("tool-calls"),
                ],
              }),
            }
          : {
              stream: simulateReadableStream<LanguageModelV3StreamPart>({
                chunks: [
                  { type: "stream-start", warnings: [] },
                  { type: "text-start", id: "t1" },
                  { type: "text-delta", id: "t1", delta: "Done." },
                  { type: "text-end", id: "t1" },
                  finishPart("stop"),
                ],
              }),
            };
      },
    });

    const repo = makeStubRepo();
    const deps: AgentTurnDeps = {
      settings,
      toolServices: makeStubServices(),
      conversationRepo: repo,
      model,
      llmModelRepo: {} as LlmModelRepository,
    };

    const turn = await runAgentTurn(
      {
        conversationId: crypto.randomUUID(),
        workspaceId: DEFAULT_WORKSPACE_ID,
        uiMessages: [
          { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
        ],
      },
      deps,
    );
    if (isErr(turn)) throw new Error("expected Ok turn");

    await consumeStream({ stream: turn.value.stream.fullStream });
    await turn.value.stream.text;

    expect(repo.finalizeAssistant).toHaveBeenCalledTimes(1);
    const finalizeArg = (
      repo.finalizeAssistant as unknown as ReturnType<typeof mock>
    ).mock.calls[0]?.[0] as { toolCalls: unknown };
    // Persisted with its outcome, not just the call: that is what lets a
    // reloaded conversation replay the real tool card.
    expect(finalizeArg.toolCalls).toMatchObject([
      {
        id: "call-1",
        name: "mcp__mcp1__remote_tool",
        arguments: {},
        state: "completed",
      },
    ]);
  });
});
