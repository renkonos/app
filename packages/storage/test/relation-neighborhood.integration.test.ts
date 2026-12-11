import { afterAll, beforeAll, expect, test } from "bun:test";
import { EntitySchema, isOk, RelationSchema } from "@renkonos/core";
import { EntityRepository } from "../repositories/entity";
import { RelationRepository } from "../repositories/relation";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

async function makeEntity(workspaceId: string, name: string): Promise<string> {
  const id = crypto.randomUUID();
  const result = await entityRepo.upsert(
    EntitySchema.parse({ id, workspaceId, name, type: "Person" }),
  );
  expect(isOk(result)).toBe(true);
  return isOk(result) ? result.value.id : id;
}

async function relate(workspaceId: string, fromId: string, toId: string) {
  const result = await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId,
      toId,
      type: "KNOWS",
    }),
  );
  expect(isOk(result)).toBe(true);
}

/**
 * Graph used across the cases below (undirected for traversal):
 *   A — B,  B — C,  C — D,  C — A     ·     E is isolated
 * Degrees: A=2, B=2, C=3, D=1, E=0.
 */
async function buildFixture() {
  const workspaceId = await createTestWorkspace("relation-neighborhood");
  const a = await makeEntity(workspaceId, "A");
  const b = await makeEntity(workspaceId, "B");
  const c = await makeEntity(workspaceId, "C");
  const d = await makeEntity(workspaceId, "D");
  const e = await makeEntity(workspaceId, "E");
  await relate(workspaceId, a, b);
  await relate(workspaceId, b, c);
  await relate(workspaceId, c, d);
  await relate(workspaceId, c, a);
  return { workspaceId, a, b, c, d, e };
}

test("neighborhoodEntityIds expands hop-by-hop from the seed", async () => {
  const { workspaceId, a, b, c, d } = await buildFixture();

  const oneHop = await relationRepo.neighborhoodEntityIds(workspaceId, a, 1);
  expect(isOk(oneHop)).toBe(true);
  if (isOk(oneHop)) {
    expect(new Set(oneHop.value)).toEqual(new Set([a, b, c]));
  }

  const twoHop = await relationRepo.neighborhoodEntityIds(workspaceId, a, 2);
  expect(isOk(twoHop)).toBe(true);
  if (isOk(twoHop)) {
    expect(new Set(twoHop.value)).toEqual(new Set([a, b, c, d]));
  }
});

test("neighborhoodEntityIds returns just the seed for an isolated node", async () => {
  const { workspaceId, e } = await buildFixture();
  const result = await relationRepo.neighborhoodEntityIds(workspaceId, e, 2);
  expect(isOk(result)).toBe(true);
  if (isOk(result)) expect(result.value).toEqual([e]);
});

test("mostConnectedEntityId picks the highest-degree entity", async () => {
  const { workspaceId, c } = await buildFixture();
  const result = await relationRepo.mostConnectedEntityId(workspaceId);
  expect(isOk(result)).toBe(true);
  if (isOk(result)) expect(result.value).toBe(c);
});

test("mostConnectedEntityId returns null for an empty workspace", async () => {
  const workspaceId = await createTestWorkspace("relation-neighborhood-empty");
  const result = await relationRepo.mostConnectedEntityId(workspaceId);
  expect(isOk(result)).toBe(true);
  if (isOk(result)) expect(result.value).toBeNull();
});
