import { afterAll, beforeAll, expect, test } from "bun:test";
import { EntitySchema, isOk, RelationSchema, unwrapOk } from "@renkonos/core";
import { EntityRepository, RelationRepository } from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { GraphService } from "../graph-service";

const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();
const service = new GraphService(entityRepo, relationRepo);

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/** Chain seed → a → b → c, so hop depth is directly observable. */
async function makeChain(
  workspaceId: string,
): Promise<[seed: string, a: string, b: string, c: string]> {
  const ids = await Promise.all(
    ["seed", "a", "b", "c"].map(async (name) => {
      const result = await entityRepo.upsert(
        EntitySchema.parse({
          id: crypto.randomUUID(),
          workspaceId,
          name,
          type: "Person",
        }),
      );
      if (!isOk(result)) throw result.error;
      return result.value.id;
    }),
  );
  for (let i = 0; i < ids.length - 1; i += 1) {
    const upserted = await relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId: ids[i],
        toId: ids[i + 1],
        type: "KNOWS",
      }),
    );
    if (!isOk(upserted)) throw upserted.error;
  }
  const [seed, a, b, c] = ids;
  if (!seed || !a || !b || !c) throw new Error("chain setup failed");
  return [seed, a, b, c];
}

test("getSubgraph walks exactly `hops` edges out from the seed", async () => {
  const workspaceId = await createTestWorkspace("subgraph-hops");
  const [seed, a, b, c] = await makeChain(workspaceId);

  const oneHop = unwrapOk(await service.getSubgraph(seed, workspaceId, 1));
  expect(oneHop.entities.map((e) => e.id).sort()).toEqual([seed, a].sort());

  const twoHop = unwrapOk(await service.getSubgraph(seed, workspaceId, 2));
  expect(twoHop.entities.map((e) => e.id).sort()).toEqual([seed, a, b].sort());

  const threeHop = unwrapOk(await service.getSubgraph(seed, workspaceId, 3));
  expect(threeHop.entities.map((e) => e.id).sort()).toEqual(
    [seed, a, b, c].sort(),
  );
});

test("getSubgraph drops half-edges leaving the walked set", async () => {
  const workspaceId = await createTestWorkspace("subgraph-closed");
  const [seed, a, b] = await makeChain(workspaceId);

  const oneHop = unwrapOk(await service.getSubgraph(seed, workspaceId, 1));
  // a→b exists in the DB and touches `a`, but `b` is outside a 1-hop walk,
  // so the edge must not come back dangling.
  const endpoints = oneHop.relations.flatMap((r) => [r.fromId, r.toId]);
  expect(endpoints).not.toContain(b);
  expect(oneHop.relations).toHaveLength(1);
  expect(oneHop.relations[0]).toMatchObject({ fromId: seed, toId: a });
});

test("getSubgraph errors on an unknown seed", async () => {
  const workspaceId = await createTestWorkspace("subgraph-missing-seed");
  const result = await service.getSubgraph(crypto.randomUUID(), workspaceId, 2);
  expect(isOk(result)).toBe(false);
});

test("getSubgraph does not cross workspace boundaries", async () => {
  const mine = await createTestWorkspace("subgraph-mine");
  const theirs = await createTestWorkspace("subgraph-theirs");
  const [seed] = await makeChain(mine);
  await makeChain(theirs);

  const out = unwrapOk(await service.getSubgraph(seed, mine, 3));
  expect(out.entities.every((e) => e.workspaceId === mine)).toBe(true);
});
