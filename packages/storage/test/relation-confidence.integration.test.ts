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
}

// M2.5: re-observation takes GREATEST(existing, incoming) so a later,
// less-confident extraction pass can't demote a fact already corroborated.
test("re-upsert with a lower confidence keeps the existing (higher) value", async () => {
  const workspaceId = await createTestWorkspace("relation-confidence-lower");
  const a = await makeEntity(workspaceId, "A");
  const b = await makeEntity(workspaceId, "B");

  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: b,
      type: "KNOWS",
      confidence: 0.9,
    }),
  );
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: b,
      type: "KNOWS",
      confidence: 0.5,
    }),
  );

  const all = await relationRepo.findAllForEntity(a, workspaceId);
  if (isOk(all)) {
    expect(all.value[0]?.confidence).toBe(0.9);
  } else {
    throw all.error;
  }
});

test("re-upsert with a higher confidence raises the stored value", async () => {
  const workspaceId = await createTestWorkspace("relation-confidence-higher");
  const a = await makeEntity(workspaceId, "A");
  const b = await makeEntity(workspaceId, "B");

  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: b,
      type: "KNOWS",
      confidence: 0.9,
    }),
  );
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: b,
      type: "KNOWS",
      confidence: 0.95,
    }),
  );

  const all = await relationRepo.findAllForEntity(a, workspaceId);
  if (isOk(all)) {
    expect(all.value[0]?.confidence).toBeCloseTo(0.95);
  } else {
    throw all.error;
  }
});
