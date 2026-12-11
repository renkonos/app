import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import type { Entity } from "@renkonos/core";
import { executeGraphSearch } from "./graph-search";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ENTITY_ID = "11111111-1111-4111-8111-111111111111";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const entity = (over: Partial<Entity> = {}): Entity =>
  ({
    id: ENTITY_ID,
    workspaceId: TEST_WORKSPACE_ID,
    name: "Ada Lovelace",
    type: "Person",
    aliases: [],
    metadata: null,
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
    updatedAt: new Date("2026-06-01T00:00:00.000Z"),
    ...over,
  }) as Entity;

const makeServices = (
  findByName: AgentToolServices["entityRepo"]["findByName"],
): AgentToolServices =>
  ({
    entityRepo: { findByName } as unknown as AgentToolServices["entityRepo"],
  }) as AgentToolServices;

describe("executeGraphSearch", () => {
  it("returns the entity when no type filter is given", async () => {
    const services = makeServices(() => okAsync(entity()));
    const out = unwrapOr(
      await executeGraphSearch({ query: "Ada Lovelace" }, services, ctx),
      { found: true, entity: null },
    );
    expect(out.found).toBe(true);
    expect(out.entity?.type).toBe("Person");
  });

  it("returns the entity when the type filter matches", async () => {
    const services = makeServices(() => okAsync(entity()));
    const out = unwrapOr(
      await executeGraphSearch(
        { query: "Ada Lovelace", type: "Person" },
        services,
        ctx,
      ),
      { found: false, entity: null },
    );
    expect(out.found).toBe(true);
  });

  it("reports not found when the type filter does not match", async () => {
    const services = makeServices(() => okAsync(entity({ type: "Person" })));
    const out = unwrapOr(
      await executeGraphSearch(
        { query: "Ada Lovelace", type: "Organization" },
        services,
        ctx,
      ),
      { found: true, entity: null },
    );
    expect(out.found).toBe(false);
    expect(out.entity).toBeNull();
  });
});
