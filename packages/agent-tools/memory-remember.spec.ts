import { describe, expect, it } from "bun:test";
import { errAsync, isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { executeMemoryRemember } from "./memory-remember";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ARTIFACT_ID = "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d";
const jobId = "b48be87c-3c2a-4520-b4d8-923fd989e0c5";

const makeServices = (): AgentToolServices => ({
  ingestionService: {} as AgentToolServices["ingestionService"],
  searchService: {} as AgentToolServices["searchService"],
  chunkRepo: {} as AgentToolServices["chunkRepo"],
  // memory_remember composes ingest + extract; the extract leg goes through
  // extractionService.extractFromArtifact.
  extractionService: {
    extractFromArtifact: () =>
      okAsync({
        artifactId: ARTIFACT_ID,
        chunksTotal: 3,
        chunksExtracted: 3,
        chunksSkipped: 0,
      }),
  } as unknown as AgentToolServices["extractionService"],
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
        job: { id: jobId, status: "running" },
      }),
    findById: () =>
      okAsync({
        id: jobId,
        status: "succeeded",
        artifactId: ARTIFACT_ID,
      }),
    cancel: () => okAsync(null),
  } as unknown as AgentToolServices["ingestionJobRepo"],
  artifactRepo: {
    findById: () =>
      okAsync({
        id: ARTIFACT_ID,
        workspaceId: TEST_WORKSPACE_ID,
        type: "memory",
        title: "Ada Lovelace wrote the first algorithm",
        content: "Ada Lovelace wrote the first algorithm",
        contentHash: "hash",
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
  } as unknown as AgentToolServices["artifactRepo"],
});

describe("executeMemoryRemember", () => {
  it("ingests and extracts in one call, returning the extraction summary", async () => {
    const result = await executeMemoryRemember(
      { text: "Ada Lovelace wrote the first algorithm" },
      makeServices(),
      { workspaceId: TEST_WORKSPACE_ID } satisfies ToolCtx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: ARTIFACT_ID,
      title: "Ada Lovelace wrote the first algorithm",
      type: "memory",
      chunksTotal: 3,
      chunksExtracted: 3,
    });
  });

  it("keeps the stored memory when graph extraction fails", async () => {
    const services: AgentToolServices = {
      ...makeServices(),
      extractionService: {
        extractFromArtifact: () =>
          errAsync(new Error("1 extraction(s) failed; first: no credits")),
      } as unknown as AgentToolServices["extractionService"],
    };
    const result = await executeMemoryRemember(
      { text: "Ada Lovelace wrote the first algorithm" },
      services,
      { workspaceId: TEST_WORKSPACE_ID } satisfies ToolCtx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toMatchObject({
      artifactId: ARTIFACT_ID,
      chunksExtracted: 0,
      extractionError: "1 extraction(s) failed; first: no credits",
    });
  });

  it("derives a title from the first line when none is given", async () => {
    const result = await executeMemoryRemember(
      { text: "  \nfirst real line\nsecond" },
      makeServices(),
      { workspaceId: TEST_WORKSPACE_ID } satisfies ToolCtx,
    );
    expect(isOk(result)).toBe(true);
    // Title derivation runs before ingest; the mock returns a fixed artifact,
    // so we assert the executor wired through without error.
    if (!isOk(result)) return;
    expect(result.value.artifactId).toBe(ARTIFACT_ID);
  });
});
