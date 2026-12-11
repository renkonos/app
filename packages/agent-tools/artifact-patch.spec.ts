import { describe, expect, it } from "bun:test";
import { errAsync, isErr, isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import type { PatchArtifactFields } from "@renkonos/storage";
import { executeArtifactPatch } from "./artifact-patch";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const TEST_ARTIFACT_ID = "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d";

/** Records what the tool handed the repo, so scoping and passthrough are assertable. */
type PatchCall = {
  id: string;
  workspaceId: string;
  fields: PatchArtifactFields;
};

const makeServices = (
  calls: PatchCall[],
  patchFails?: Error,
): AgentToolServices =>
  ({
    ingestionService: {} as AgentToolServices["ingestionService"],
    ingestionJobRepo: {} as AgentToolServices["ingestionJobRepo"],
    searchService: {} as AgentToolServices["searchService"],
    chunkRepo: {} as AgentToolServices["chunkRepo"],
    extractionService: {} as AgentToolServices["extractionService"],
    graphService: {} as AgentToolServices["graphService"],
    resolutionService: {} as AgentToolServices["resolutionService"],
    entityRepo: {} as AgentToolServices["entityRepo"],
    settings: SettingsSchema.parse({}),
    workspaceRepo: {} as AgentToolServices["workspaceRepo"],
    workspaceDriftRepo: {} as AgentToolServices["workspaceDriftRepo"],
    llmModelRepo: {} as AgentToolServices["llmModelRepo"],
    evalRunRepo: {} as AgentToolServices["evalRunRepo"],
    artifactRepo: {
      patch: (id: string, workspaceId: string, fields: PatchArtifactFields) => {
        calls.push({ id, workspaceId, fields });
        return patchFails
          ? errAsync(patchFails)
          : okAsync({
              id,
              title: fields.title ?? "Original title",
              type: fields.type ?? "note",
            });
      },
    } as unknown as AgentToolServices["artifactRepo"],
  }) as AgentToolServices;

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

describe("executeArtifactPatch", () => {
  it("patches the title alone, leaving other fields undefined", async () => {
    const calls: PatchCall[] = [];
    const result = await executeArtifactPatch(
      { artifactId: TEST_ARTIFACT_ID, title: "Renamed" },
      makeServices(calls),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.title).toBe("Renamed");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fields).toEqual({
      title: "Renamed",
      type: undefined,
      metadata: undefined,
    });
  });

  it("patches the type alone", async () => {
    const calls: PatchCall[] = [];
    const result = await executeArtifactPatch(
      { artifactId: TEST_ARTIFACT_ID, type: "documentation" },
      makeServices(calls),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.type).toBe("documentation");
    expect(calls[0]?.fields.title).toBeUndefined();
  });

  it("patches metadata alone", async () => {
    const calls: PatchCall[] = [];
    const result = await executeArtifactPatch(
      { artifactId: TEST_ARTIFACT_ID, metadata: { source: "manual" } },
      makeServices(calls),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    expect(calls[0]?.fields.metadata).toEqual({ source: "manual" });
  });

  it("passes every field through together", async () => {
    const calls: PatchCall[] = [];
    await executeArtifactPatch(
      {
        artifactId: TEST_ARTIFACT_ID,
        title: "Renamed",
        type: "documentation",
        metadata: { source: "manual" },
      },
      makeServices(calls),
      ctx,
    );

    expect(calls[0]?.fields).toEqual({
      title: "Renamed",
      type: "documentation",
      metadata: { source: "manual" },
    });
  });

  it("scopes the patch to the context workspace, not a model-supplied one", async () => {
    const calls: PatchCall[] = [];
    await executeArtifactPatch(
      { artifactId: TEST_ARTIFACT_ID, title: "Renamed" },
      makeServices(calls),
      ctx,
    );

    expect(calls[0]?.workspaceId).toBe(TEST_WORKSPACE_ID);
    expect(calls[0]?.id).toBe(TEST_ARTIFACT_ID);
  });

  it("propagates a repository failure rather than reporting success", async () => {
    const calls: PatchCall[] = [];
    const result = await executeArtifactPatch(
      { artifactId: TEST_ARTIFACT_ID, title: "Renamed" },
      makeServices(calls, new Error("artifact not found")),
      ctx,
    );

    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.message).toContain("not found");
  });

  it("never enqueues an ingestion job — that is the point of the tool", async () => {
    const calls: PatchCall[] = [];
    const services = makeServices(calls);
    // `ingestionJobRepo` is the empty stub: any attempt to enqueue would throw
    // rather than silently pass.
    const result = await executeArtifactPatch(
      { artifactId: TEST_ARTIFACT_ID, title: "Renamed" },
      services,
      ctx,
    );

    expect(isOk(result)).toBe(true);
  });
});
