import { describe, expect, it } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import { GraphService } from "@renkonos/graph";
import type { EntityRepository, RelationRepository } from "@renkonos/storage";
import { executeGraphAddObservations } from "./graph-add-observations";
import { executeGraphUpdateRelation } from "./graph-update-relation";
import type { AgentToolServices, ToolCtx } from "./types";

const WS = "00000000-0000-4000-8000-000000000099";
const ctx: ToolCtx = { workspaceId: WS };
const ENTITY = "11111111-1111-4111-8111-111111111111";
const RELATION = "22222222-2222-4222-8222-222222222222";

const servicesWith = (graphService: GraphService): AgentToolServices =>
  ({ graphService }) as unknown as AgentToolServices;

describe("executeGraphAddObservations", () => {
  it("appends to existing observations and preserves other metadata", async () => {
    let written: Record<string, unknown> | undefined;
    const entityRepo = {
      findById: () =>
        okAsync({ id: ENTITY, metadata: { observations: ["old"], tag: "x" } }),
      updateMetadata: (
        _id: string,
        _ws: string,
        meta: Record<string, unknown>,
      ) => {
        written = meta;
        return okAsync(undefined);
      },
    } as unknown as EntityRepository;
    const graph = new GraphService(entityRepo, {} as RelationRepository);

    const result = await executeGraphAddObservations(
      { entityId: ENTITY, observations: ["a", "b"] },
      servicesWith(graph),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({ entityId: ENTITY, added: 2, total: 3 });
    expect(written?.observations).toEqual(["old", "a", "b"]);
    expect(written?.tag).toBe("x");
  });

  it("errors when the entity does not exist", async () => {
    const entityRepo = {
      findById: () => okAsync(null),
    } as unknown as EntityRepository;
    const graph = new GraphService(entityRepo, {} as RelationRepository);

    const result = await executeGraphAddObservations(
      { entityId: ENTITY, observations: ["a"] },
      servicesWith(graph),
      ctx,
    );

    expect(isOk(result)).toBe(false);
    if (isOk(result)) return;
    expect(result.error.message).toContain("not found");
  });
});

describe("executeGraphUpdateRelation", () => {
  it("forwards only the provided fields and serializes the validity window", async () => {
    let seen: Record<string, unknown> | undefined;
    const relationRepo = {
      update: (_id: string, _ws: string, fields: Record<string, unknown>) => {
        seen = fields;
        return okAsync({
          id: RELATION,
          fromId: "a",
          toId: "b",
          type: "KNOWS",
          weight: 2.5,
          confidence: 1,
          validFrom: new Date("2020-01-01T00:00:00.000Z"),
          validTo: null,
          metadata: {},
        });
      },
    } as unknown as RelationRepository;
    const graph = new GraphService({} as EntityRepository, relationRepo);

    const result = await executeGraphUpdateRelation(
      { relationId: RELATION, weight: 2.5, validTo: null },
      servicesWith(graph),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      relationId: RELATION,
      weight: 2.5,
      validFrom: "2020-01-01T00:00:00.000Z",
      validTo: null,
    });
    // weight + validTo provided; validFrom omitted → not forwarded.
    expect(seen).toEqual({ weight: 2.5, validTo: null });
  });
});
