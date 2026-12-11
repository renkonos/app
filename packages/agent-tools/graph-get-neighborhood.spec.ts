import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import { executeGraphGetNeighborhood } from "./graph-get-neighborhood";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ENTITY_ID = "11111111-1111-4111-8111-111111111111";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const entity = { id: ENTITY_ID, name: "Ada", type: "Person" };

const relation = (
  id: string,
  neighborName: string,
  validFrom: Date | null,
  validTo: Date | null,
) => ({
  relation: {
    id,
    type: "WORKS_ON",
    weight: 1,
    confidence: 0.9,
    validFrom,
    validTo,
  },
  direction: "out" as const,
  neighbor: { id: `${id}-n`, name: neighborName, type: "Project" },
});

const services = {
  graphService: {
    getNeighborhood: () =>
      okAsync({
        entity,
        relations: [
          relation(
            "22222222-2222-4222-8222-222222222222",
            "Analytical Engine",
            new Date("2020-01-01T00:00:00.000Z"),
            new Date("2023-01-01T00:00:00.000Z"),
          ),
          relation(
            "33333333-3333-4333-8333-333333333333",
            "Difference Engine",
            new Date("2024-01-01T00:00:00.000Z"),
            null,
          ),
        ],
      }),
  },
} as unknown as AgentToolServices;

const run = (asOf?: string) =>
  executeGraphGetNeighborhood({ entityId: ENTITY_ID, asOf }, services, ctx);

const neighborNames = (out: Awaited<ReturnType<typeof run>>) =>
  unwrapOr(out, undefined)?.relations.map((r) => r.neighbor.name);

describe("executeGraphGetNeighborhood", () => {
  it("returns every relation when asOf is omitted", async () => {
    expect(neighborNames(await run())).toEqual([
      "Analytical Engine",
      "Difference Engine",
    ]);
  });

  it("keeps only relations valid at asOf", async () => {
    expect(neighborNames(await run("2021-06-01T00:00:00.000Z"))).toEqual([
      "Analytical Engine",
    ]);
  });

  it("drops relations that had not started at asOf", async () => {
    expect(neighborNames(await run("2023-06-01T00:00:00.000Z"))).toEqual([]);
  });

  it("flags a relation valid at asOf but ended since as former", async () => {
    const out = unwrapOr(await run("2021-06-01T00:00:00.000Z"), undefined);
    expect(out?.relations[0]?.former).toBe(true);
    expect(out?.relations[0]?.validTo).toBe("2023-01-01T00:00:00.000Z");
  });
});
