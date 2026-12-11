import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import { executeGraphGetSubgraph } from "./graph-get-subgraph";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const SEED_ID = "11111111-1111-4111-8111-111111111111";
const HOP1_ID = "22222222-2222-4222-8222-222222222222";
const HOP2_ID = "33333333-3333-4333-8333-333333333333";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const seed = { id: SEED_ID, name: "Ada", type: "Person" };
const hop1 = { id: HOP1_ID, name: "Analytical Engine", type: "Project" };
const hop2 = { id: HOP2_ID, name: "Charles", type: "Person" };

const relation = (
  id: string,
  fromId: string,
  toId: string,
  validFrom: Date | null,
  validTo: Date | null,
) => ({
  id,
  type: "WORKS_ON",
  fromId,
  toId,
  weight: 1,
  confidence: 0.9,
  validFrom,
  validTo,
});

let capturedHops: number | undefined;

const services = {
  graphService: {
    getSubgraph: (_entityId: string, _workspaceId: string, hops: number) => {
      capturedHops = hops;
      return okAsync({
        seed,
        entities: [seed, hop1, hop2],
        relations: [
          relation(
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            SEED_ID,
            HOP1_ID,
            new Date("2020-01-01T00:00:00.000Z"),
            new Date("2023-01-01T00:00:00.000Z"),
          ),
          relation(
            "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            HOP1_ID,
            HOP2_ID,
            new Date("2024-01-01T00:00:00.000Z"),
            null,
          ),
        ],
      });
    },
  },
} as unknown as AgentToolServices;

const run = (hops = 2, asOf?: string) =>
  executeGraphGetSubgraph({ entityId: SEED_ID, hops, asOf }, services, ctx);

const relationIds = (out: Awaited<ReturnType<typeof run>>) =>
  unwrapOr(out, undefined)?.relations.map((r) => r.relationId);

describe("executeGraphGetSubgraph", () => {
  it("returns the whole walked set when asOf is omitted", async () => {
    const out = unwrapOr(await run(), undefined);
    expect(out?.seed.name).toBe("Ada");
    expect(out?.entities.map((e) => e.name)).toEqual([
      "Ada",
      "Analytical Engine",
      "Charles",
    ]);
    expect(out?.relations).toHaveLength(2);
  });

  it("exposes raw fromId/toId rather than a seed-relative neighbor", async () => {
    const out = unwrapOr(await run(), undefined);
    // The hop-2 edge touches neither endpoint of the seed — a seed-relative
    // `direction` could not describe it.
    expect(out?.relations[1]).toMatchObject({ fromId: HOP1_ID, toId: HOP2_ID });
  });

  it("keeps only relations valid at asOf", async () => {
    expect(await run(2, "2021-06-01T00:00:00.000Z").then(relationIds)).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ]);
  });

  it("flags a relation valid at asOf but ended since as former", async () => {
    const out = unwrapOr(await run(2, "2021-06-01T00:00:00.000Z"), undefined);
    expect(out?.relations[0]?.former).toBe(true);
    expect(out?.relations[0]?.validTo).toBe("2023-01-01T00:00:00.000Z");
  });

  it("passes hops through to the service", async () => {
    await run(4);
    expect(capturedHops).toBe(4);
  });
});
