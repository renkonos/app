import { describe, expect, it } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { executeArtifactUpdate } from "./artifact-update";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const TEST_ARTIFACT_ID = "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d";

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
            kind: "update",
            status: "running",
            input: {
              kind: "update",
              artifactId: TEST_ARTIFACT_ID,
              content: "# Doc v2",
              extractGraph: false,
            },
            requestHash: "hash",
            artifactId: TEST_ARTIFACT_ID,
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
          kind: "update",
          status: "succeeded",
          input: {
            kind: "update",
            artifactId: TEST_ARTIFACT_ID,
            content: "# Doc v2",
            extractGraph: false,
          },
          requestHash: "hash",
          artifactId: TEST_ARTIFACT_ID,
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
          id: TEST_ARTIFACT_ID,
          workspaceId: TEST_WORKSPACE_ID,
          type: "markdown",
          title: "Doc",
          content: "# Doc v2",
          contentHash: "hash",
          metadata: {},
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
    } as unknown as AgentToolServices["artifactRepo"],
  };
}

describe("executeArtifactUpdate", () => {
  it("enqueues an update job and waits for it to succeed", async () => {
    const result = await executeArtifactUpdate(
      {
        artifactId: TEST_ARTIFACT_ID,
        content: "# Doc v2",
      },
      makeServices(),
      {
        workspaceId: TEST_WORKSPACE_ID,
      } satisfies ToolCtx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: TEST_ARTIFACT_ID,
      title: "Doc",
      type: "markdown",
    });
  });
});
