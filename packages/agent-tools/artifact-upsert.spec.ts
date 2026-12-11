import { describe, expect, it } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { executeArtifactUpsert } from "./artifact-upsert";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const TEST_ARTIFACT_ID = "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d";
const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

type ServiceOverrides = {
  existing?: {
    id: string;
    workspaceId: string;
    type: string;
    title: string;
    content: string;
    contentHash: string;
    metadata: Record<string, unknown>;
    createdAt: Date;
    updatedAt: Date;
  } | null;
};

function makeServices(overrides?: ServiceOverrides): AgentToolServices {
  const jobId = "b48be87c-3c2a-4520-b4d8-923fd989e0c5";
  const existing =
    overrides?.existing === undefined
      ? {
          id: TEST_ARTIFACT_ID,
          workspaceId: TEST_WORKSPACE_ID,
          type: "markdown",
          title: "Doc",
          content: "# Doc",
          contentHash: "hash",
          metadata: { externalKey: "ext-1" },
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      : overrides.existing;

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
            kind: existing ? "update" : "text",
            status: "running",
            input: {},
            requestHash: "hash",
            artifactId: existing ? existing.id : null,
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
          kind: existing ? "update" : "text",
          status: "succeeded",
          input: {},
          requestHash: "hash",
          artifactId: existing
            ? existing.id
            : "45f63eb6-28ef-4352-b6f0-bbcda4d3d28e",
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
      findByExternalKey: () => okAsync(existing ?? null),
      findById: () =>
        okAsync(
          existing ?? {
            id: "45f63eb6-28ef-4352-b6f0-bbcda4d3d28e",
            workspaceId: TEST_WORKSPACE_ID,
            type: "markdown",
            title: "New Doc",
            content: "# New Doc",
            contentHash: "hash2",
            metadata: { externalKey: "ext-1" },
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ),
    } as unknown as AgentToolServices["artifactRepo"],
  };
}

describe("executeArtifactUpsert", () => {
  it("updates the existing artifact when externalKey is found", async () => {
    const result = await executeArtifactUpsert(
      { externalKey: "ext-1", content: "# Doc v2" },
      makeServices(),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: TEST_ARTIFACT_ID,
      title: "Doc",
      type: "markdown",
      created: false,
    });
  });

  it("creates a new artifact when externalKey is not found", async () => {
    const result = await executeArtifactUpsert(
      {
        externalKey: "ext-new",
        content: "# New Doc",
        title: "New Doc",
        type: "markdown",
      },
      makeServices({ existing: null }),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: "45f63eb6-28ef-4352-b6f0-bbcda4d3d28e",
      title: "New Doc",
      type: "markdown",
      created: true,
    });
  });

  it("errors when creating without title/type", async () => {
    const result = await executeArtifactUpsert(
      { externalKey: "ext-new", content: "# New Doc" },
      makeServices({ existing: null }),
      ctx,
    );

    expect(isOk(result)).toBe(false);
  });
});
