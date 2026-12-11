import { describe, expect, it } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { executeArtifactIngest } from "./artifact-ingest";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";

function makeServices(): AgentToolServices {
  const jobId = "b48be87c-3c2a-4520-b4d8-923fd989e0c5";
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
            kind: "text",
            status: "running",
            input: {
              kind: "text",
              title: "Doc",
              type: "markdown",
              content: "# Doc",
              metadata: {},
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
          kind: "text",
          status: "succeeded",
          input: {
            kind: "text",
            title: "Doc",
            type: "markdown",
            content: "# Doc",
            metadata: {},
            extractGraph: false,
          },
          requestHash: "hash",
          artifactId: "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d",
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
          id: "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d",
          workspaceId: TEST_WORKSPACE_ID,
          type: "markdown",
          title: "Doc",
          content: "# Doc",
          contentHash: "hash",
          metadata: {},
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
    } as unknown as AgentToolServices["artifactRepo"],
  };
}

describe("executeArtifactIngest", () => {
  it("enqueues text ingestion and waits for the queued job to succeed", async () => {
    const result = await executeArtifactIngest(
      {
        title: "Doc",
        type: "markdown",
        content: "# Doc",
      },
      makeServices(),
      {
        workspaceId: TEST_WORKSPACE_ID,
      } satisfies ToolCtx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d",
      title: "Doc",
      type: "markdown",
    });
  });
});
