import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  EntitySchema,
  isOk,
  RELATION_WEIGHT,
  RelationSchema,
  unwrapOk,
} from "@renkonos/core";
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

async function seedRelation(tag: string): Promise<{
  workspaceId: string;
  relationId: string;
  fromId: string;
}> {
  const workspaceId = await createTestWorkspace(`relweight-${tag}`);
  const makeEntity = (name: string) =>
    entityRepo
      .upsert(
        EntitySchema.parse({
          id: crypto.randomUUID(),
          workspaceId,
          name: `${name}-${tag}`,
          type: "Concept",
        }),
      )
      .then(unwrapOk);
  const from = await makeEntity("from");
  const to = await makeEntity("to");
  const relation = unwrapOk(
    await relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId: from.id,
        toId: to.id,
        type: "RELATES_TO",
      }),
    ),
  );
  expect(relation.weight).toBe(RELATION_WEIGHT.BASELINE);
  return { workspaceId, relationId: relation.id, fromId: from.id };
}

test("applyFeedback bumps weight up by the delta", async () => {
  const { workspaceId, relationId } = await seedRelation("bump");
  const updated = unwrapOk(
    await relationRepo.applyFeedback(
      relationId,
      workspaceId,
      RELATION_WEIGHT.STEP,
    ),
  );
  expect(updated.weight).toBeCloseTo(
    RELATION_WEIGHT.BASELINE + RELATION_WEIGHT.STEP,
  );
});

test("applyFeedback decrements weight on negative delta", async () => {
  const { workspaceId, relationId } = await seedRelation("decrement");
  const updated = unwrapOk(
    await relationRepo.applyFeedback(
      relationId,
      workspaceId,
      -RELATION_WEIGHT.STEP,
    ),
  );
  expect(updated.weight).toBeCloseTo(
    RELATION_WEIGHT.BASELINE - RELATION_WEIGHT.STEP,
  );
});

test("applyFeedback clamps to the cap and floor", async () => {
  const { workspaceId, relationId } = await seedRelation("bounds");
  const high = unwrapOk(
    await relationRepo.applyFeedback(relationId, workspaceId, 100),
  );
  expect(high.weight).toBe(RELATION_WEIGHT.MAX);
  const low = unwrapOk(
    await relationRepo.applyFeedback(relationId, workspaceId, -100),
  );
  expect(low.weight).toBe(RELATION_WEIGHT.MIN);
});

test("applyFeedback errors on an unknown relation", async () => {
  const workspaceId = await createTestWorkspace("relweight-missing");
  const result = await relationRepo.applyFeedback(
    crypto.randomUUID(),
    workspaceId,
    RELATION_WEIGHT.STEP,
  );
  expect(isOk(result)).toBe(false);
});

test("decayWeights pulls an off-baseline weight toward baseline", async () => {
  const { workspaceId, relationId, fromId } = await seedRelation("decay");
  await relationRepo.applyFeedback(
    relationId,
    workspaceId,
    RELATION_WEIGHT.MAX,
  );
  const [before] = unwrapOk(
    await relationRepo.findAllForEntity(fromId, workspaceId),
  );

  const nudged = unwrapOk(await relationRepo.decayWeights(workspaceId));
  expect(nudged).toBe(1);

  const [after] = unwrapOk(
    await relationRepo.findAllForEntity(fromId, workspaceId),
  );
  // weight moved down toward baseline but hasn't reached it
  expect(after?.weight).toBeLessThan(before?.weight ?? 0);
  expect(after?.weight).toBeGreaterThan(RELATION_WEIGHT.BASELINE);
});
