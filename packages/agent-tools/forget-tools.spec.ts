import { describe, expect, it } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { executeArtifactForget } from "./artifact-forget";
import { executeGraphForgetEntity } from "./graph-forget-entity";
import { executeGraphForgetRelation } from "./graph-forget-relation";
import type { AgentToolServices, ToolCtx } from "./types";

const WS = "00000000-0000-4000-8000-000000000099";
const ctx: ToolCtx = { workspaceId: WS };
const ARTIFACT = "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d";
const ENTITY = "11111111-1111-4111-8111-111111111111";
const RELATION = "22222222-2222-4222-8222-222222222222";

describe("executeArtifactForget", () => {
  it("deletes the artifact and reports orphan entities cleaned up", async () => {
    const services = {
      artifactRepo: {
        delete: () => okAsync(undefined),
      },
      entityRepo: {
        deleteOrphans: () => okAsync(3),
      },
    } as unknown as AgentToolServices;

    const result = await executeArtifactForget(
      { artifactId: ARTIFACT },
      services,
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      artifactId: ARTIFACT,
      orphanEntitiesRemoved: 3,
    });
  });
});

describe("executeGraphForgetEntity", () => {
  it("forgets the entity and echoes its id", async () => {
    const services = {
      graphService: { forgetEntity: () => okAsync(undefined) },
    } as unknown as AgentToolServices;

    const result = await executeGraphForgetEntity(
      { entityId: ENTITY },
      services,
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({ entityId: ENTITY });
  });
});

describe("executeGraphForgetRelation", () => {
  it("forgets the relation and echoes its id", async () => {
    const services = {
      graphService: { forgetRelation: () => okAsync(undefined) },
    } as unknown as AgentToolServices;

    const result = await executeGraphForgetRelation(
      { relationId: RELATION },
      services,
      ctx,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({ relationId: RELATION });
  });
});
