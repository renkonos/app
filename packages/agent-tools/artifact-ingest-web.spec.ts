import { describe, expect, it } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { executeArtifactIngestWeb } from "./artifact-ingest-web";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";

function makeServices(): AgentToolServices {
  const jobId = "2db4deec-c6cc-4661-9d7a-2ca18d950f31";
  return {
    ingestionService: {} as AgentToolServices["ingestionService"],
    searchService: {} as AgentToolServices["searchService"],
    chunkRepo: {} as AgentToolServices["chunkRepo"],
    extractionService: {} as AgentToolServices["extractionService"],
    graphService: {} as AgentToolServices["graphService"],
    resolutionService: {} as AgentToolServices["resolutionService"],
    entityRepo: {} as AgentToolServices["entityRepo"],
    settings: SettingsSchema.parse({}),
    workspaceRepo: {
      findById: () => okAsync(null),
    } as unknown as AgentToolServices["workspaceRepo"],
    workspaceDriftRepo: {} as AgentToolServices["workspaceDriftRepo"],
    llmModelRepo: {
      getDefault: () => okAsync({ modelId: "embeddinggemma:300m" }),
      list: () => okAsync([]),
    } as unknown as AgentToolServices["llmModelRepo"],
    evalRunRepo: {} as AgentToolServices["evalRunRepo"],
    ingestionJobRepo: {
      enqueue: () =>
        okAsync({
          deduped: false,
          job: {
            id: jobId,
            workspaceId: TEST_WORKSPACE_ID,
            kind: "web",
            status: "running",
            input: {
              kind: "web",
              url: "https://example.com/post",
              extractGraph: false,
            },
            requestHash: "hash",
            artifactId: null,
            resumed: false,
            warnings: [],
            errorCode: null,
            errorMessage: null,
            attempts: 0,
            maxAttempts: 3,
            runAfter: new Date(),
            claimedBy: null,
            startedAt: null,
            finishedAt: null,
            lastHeartbeatAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        }),
      findById: () =>
        okAsync({
          id: jobId,
          workspaceId: TEST_WORKSPACE_ID,
          kind: "web",
          status: "succeeded",
          input: {
            kind: "web",
            url: "https://example.com/post",
            extractGraph: false,
          },
          requestHash: "hash",
          artifactId: "f1c677d5-2b8b-4cf0-8d8f-e667c86c630e",
          resumed: false,
          warnings: [],
          errorCode: null,
          errorMessage: null,
          attempts: 1,
          maxAttempts: 3,
          runAfter: new Date(),
          claimedBy: null,
          startedAt: new Date(),
          finishedAt: new Date(),
          lastHeartbeatAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      cancel: () => okAsync(null),
    } as unknown as AgentToolServices["ingestionJobRepo"],
    artifactRepo: {
      findById: () =>
        okAsync({
          id: "f1c677d5-2b8b-4cf0-8d8f-e667c86c630e",
          workspaceId: TEST_WORKSPACE_ID,
          type: "webpage",
          title: "Example Post",
          content: "body",
          contentHash: "hash",
          metadata: {},
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
    } as unknown as AgentToolServices["artifactRepo"],
  };
}

describe("executeArtifactIngestWeb", () => {
  it("enqueues and waits for the queued job to succeed", async () => {
    const result = await executeArtifactIngestWeb(
      {
        url: "https://example.com/post",
      },
      makeServices(),
      {
        workspaceId: TEST_WORKSPACE_ID,
      } satisfies ToolCtx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: "f1c677d5-2b8b-4cf0-8d8f-e667c86c630e",
      title: "Example Post",
      url: "https://example.com/post",
    });
  });
});
