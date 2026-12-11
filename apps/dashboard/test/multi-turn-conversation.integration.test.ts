import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import type {
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";
import { isErr, okAsync } from "@onrails/result";
import type { AgentToolServices } from "@renkonos/agent-tools";
import { SettingsSchema } from "@renkonos/core";
import type {
  ExtractionService,
  GraphService,
  ResolutionService,
} from "@renkonos/graph";
import type { IngestionService } from "@renkonos/ingestion";
import type { SearchService } from "@renkonos/search";
import {
  ArtifactRepository,
  ConversationRepository,
  EntityRepository,
  type LlmModelRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { driveConversation } from "~/server/agent/eval/conversation-driver";
import { checkConversationInvariants } from "~/server/agent/eval/conversation-invariants";
import type { AgentTurnDeps } from "~/server/agent/turn";

/**
 * The deterministic half of #236: a real multi-turn conversation, persisted to
 * a real Postgres, driven through the real `runAgentTurn` — with a scripted
 * model so the assertions are about conversation *state*, not answer quality.
 *
 * This is the tier that can gate CI. The properties it covers (history
 * actually reaches the model, tool calls persist terminal outcomes, a failed
 * turn doesn't poison the next one) are exactly the ones a single-question
 * retrieval eval cannot express and unit tests with a stubbed repo miss,
 * because they turn on what survives the persistence round-trip.
 */

const fakeUsage: LanguageModelV3Usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const finish = (
  unified: LanguageModelV3FinishReason["unified"],
): LanguageModelV3StreamPart => ({
  type: "finish",
  usage: fakeUsage,
  finishReason: { unified, raw: unified },
});

const textChunks = (text: string): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  finish("stop"),
];

/**
 * Real repositories wherever the turn actually reads one — the workspace row
 * (timezone anchor, #254) and the artifact-type vocabulary both feed the
 * system prompt, and stubbing them makes the harness silently exercise the
 * degraded path instead of the real one. Only the services this scripted
 * model never reaches stay empty.
 */
const realServices = (): AgentToolServices =>
  ({
    ingestionService: {} as IngestionService,
    ingestionJobRepo: {} as AgentToolServices["ingestionJobRepo"],
    artifactRepo: new ArtifactRepository(),
    chunkRepo: {} as AgentToolServices["chunkRepo"],
    searchService: {
      search: mock(() => okAsync([])),
    } as unknown as SearchService,
    extractionService: {} as ExtractionService,
    graphService: {} as GraphService,
    resolutionService: {} as ResolutionService,
    entityRepo: new EntityRepository(),
    workspaceRepo: new WorkspaceRepository(),
    workspaceDriftRepo: {} as AgentToolServices["workspaceDriftRepo"],
    llmModelRepo: {} as AgentToolServices["llmModelRepo"],
    evalRunRepo: {} as AgentToolServices["evalRunRepo"],
    settings: SettingsSchema.parse({}),
  }) as AgentToolServices;

/** Prompts the model was handed, one entry per turn, in order. */
type SeenPrompts = { prompts: unknown[] };

/**
 * A model that answers with a canned line per turn and records the prompt it
 * was given. Recording the prompt is the only way to assert that rehydrated
 * history actually reached the model rather than merely being persisted.
 */
const scriptedModel = (replies: readonly string[], seen: SeenPrompts) =>
  new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      const reply = replies[seen.prompts.length] ?? "ok";
      seen.prompts.push(prompt);
      return {
        stream: simulateReadableStream<LanguageModelV3StreamPart>({
          chunks: textChunks(reply),
        }),
      };
    },
  });

const makeDeps = (
  model: AgentTurnDeps["model"],
  conversationRepo: ConversationRepository,
): AgentTurnDeps => ({
  settings: SettingsSchema.parse({
    agent: { maxIterations: 2, confirmMutations: false },
  }),
  toolServices: realServices(),
  conversationRepo,
  model,
  llmModelRepo: {
    findByProviderAndModelId: mock(() => okAsync({ contextLength: 32_000 })),
  } as unknown as LlmModelRepository,
  modelDescriptor: {
    provider: "ollama",
    modelId: "test",
    knownBadToolCalling: false,
  },
});

describe("multi-turn conversation over persisted history", () => {
  const conversationRepo = new ConversationRepository();
  let workspaceId = "";

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("multi-turn-eval-test");
  });

  afterAll(teardownTestDatabase);

  const newConversation = async (): Promise<string> => {
    const created = await conversationRepo.create({
      workspaceId,
      title: null,
      agentMode: null,
    });
    if (isErr(created)) throw created.error;
    return created.value.id;
  };

  it("replays each turn's persisted history into the next turn", async () => {
    const seen: SeenPrompts = { prompts: [] };
    const conversationId = await newConversation();
    const turns = await driveConversation({
      conversationId,
      workspaceId,
      userTurns: [
        "My favourite colour is vermilion.",
        "What is the capital of Portugal?",
        "What did I say my favourite colour was?",
      ],
      conversationRepo,
      deps: makeDeps(
        scriptedModel(["Noted.", "Lisbon.", "Vermilion."], seen),
        conversationRepo,
      ),
    });

    expect(turns).toHaveLength(3);
    // History grows monotonically: turn 0 sees nothing, each later turn sees
    // the prior exchanges rebuilt from rows.
    expect(turns.map((t) => t.historyLength)).toEqual([0, 2, 4]);

    // The claim that matters: the third turn's prompt actually carries the
    // first turn's content. Persisting history and *sending* it are different
    // failures, and only the second one changes an answer.
    expect(JSON.stringify(seen.prompts[2])).toContain("vermilion");
    expect(turns.at(-1)?.assistantText).toBe("Vermilion.");
  });

  it("leaves no structural violations across a conversation", async () => {
    const seen: SeenPrompts = { prompts: [] };
    const conversationId = await newConversation();
    const turns = await driveConversation({
      conversationId,
      workspaceId,
      userTurns: ["one", "two", "three", "four"],
      conversationRepo,
      deps: makeDeps(
        scriptedModel(["1", "2", "3", "4"], seen),
        conversationRepo,
      ),
    });

    for (const turn of turns) {
      expect(turn.violations).toEqual([]);
    }

    const loaded = await conversationRepo.getWithMessages(
      conversationId,
      workspaceId,
    );
    if (isErr(loaded) || !loaded.value) throw new Error("conversation missing");
    expect(checkConversationInvariants(loaded.value.messages)).toEqual([]);
    // Every scripted turn produced exactly one user row — no drops, no
    // duplicates from the rehydrate-and-resend loop.
    expect(loaded.value.messages.filter((m) => m.role === "user")).toHaveLength(
      4,
    );
  });

  it("keeps answering after a turn fails mid-stream", async () => {
    // A turn that dies is the setup for #232: whatever it persisted is
    // replayed into every later turn. The next turn must still run, and the
    // history must still be structurally replayable.
    const seen: SeenPrompts = { prompts: [] };
    const failing = new MockLanguageModelV3({
      doStream: async ({ prompt }) => {
        seen.prompts.push(prompt);
        if (seen.prompts.length === 2) throw new Error("provider exploded");
        return {
          stream: simulateReadableStream<LanguageModelV3StreamPart>({
            chunks: textChunks("fine"),
          }),
        };
      },
    });

    const conversationId = await newConversation();
    const deps = makeDeps(failing, conversationRepo);
    const driven = await driveConversation({
      conversationId,
      workspaceId,
      userTurns: ["first"],
      conversationRepo,
      deps,
    });
    expect(driven[0]?.assistantText).toBe("fine");

    await expect(
      driveConversation({
        conversationId,
        workspaceId,
        userTurns: ["second, this one explodes"],
        conversationRepo,
        deps,
      }),
    ).rejects.toThrow();

    // The recovery turn is the assertion: the failed turn's rows rehydrate
    // into a history the loop can still replay.
    const recovered = await driveConversation({
      conversationId,
      workspaceId,
      userTurns: ["third, after the failure"],
      conversationRepo,
      deps,
    });
    expect(recovered[0]?.assistantText).toBe("fine");
    expect(
      recovered[0]?.violations.filter((v) => v.kind === "unresolved-tool-call"),
    ).toEqual([]);
  });
});
