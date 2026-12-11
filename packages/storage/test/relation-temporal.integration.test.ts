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

const DAY_MS = 24 * 60 * 60 * 1000;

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

test("confidence + temporal fields round-trip through upsert", async () => {
  const workspaceId = await createTestWorkspace("relation-temporal-roundtrip");
  const a = await makeEntity(workspaceId, "A");
  const b = await makeEntity(workspaceId, "B");
  const validFrom = new Date(Date.now() - DAY_MS);
  const validTo = new Date(Date.now() - 1000);

  const upserted = await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: b,
      type: "WORKED_AT",
      confidence: 0.42,
      validFrom,
      validTo,
    }),
  );
  expect(isOk(upserted)).toBe(true);

  const all = await relationRepo.findAllForEntity(a, workspaceId);
  expect(isOk(all)).toBe(true);
  if (isOk(all)) {
    const r = all.value[0];
    expect(r?.confidence).toBeCloseTo(0.42);
    expect(r?.validFrom?.getTime()).toBe(validFrom.getTime());
    expect(r?.validTo?.getTime()).toBe(validTo.getTime());
  }
});

test("defaults: un-scored relation is confidence 0.7 with no validity bounds", async () => {
  const workspaceId = await createTestWorkspace("relation-temporal-defaults");
  const a = await makeEntity(workspaceId, "A");
  const b = await makeEntity(workspaceId, "B");
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: b,
      type: "KNOWS",
    }),
  );
  const all = await relationRepo.findAllForEntity(a, workspaceId);
  if (isOk(all)) {
    expect(all.value[0]?.confidence).toBe(0.7);
    expect(all.value[0]?.validTo ?? null).toBeNull();
  }
});

test("findForEntities filters by currentlyValid and minConfidence (opt-in)", async () => {
  const workspaceId = await createTestWorkspace("relation-temporal-filter");
  const a = await makeEntity(workspaceId, "A");
  const current = await makeEntity(workspaceId, "Current");
  const former = await makeEntity(workspaceId, "Former");
  const lowConf = await makeEntity(workspaceId, "LowConf");

  // Currently valid, confident.
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: current,
      type: "WORKS_AT",
      confidence: 1,
    }),
  );
  // Former (validTo in the past).
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: former,
      type: "WORKED_AT",
      validTo: new Date(Date.now() - DAY_MS),
    }),
  );
  // Low confidence, still valid.
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: a,
      toId: lowConf,
      type: "MAYBE_KNOWS",
      confidence: 0.3,
    }),
  );

  const unfiltered = await relationRepo.findForEntities([a], workspaceId);
  if (isOk(unfiltered)) expect(unfiltered.value.length).toBe(3);

  const validOnly = await relationRepo.findForEntities([a], workspaceId, {
    currentlyValid: true,
  });
  if (isOk(validOnly)) {
    const toIds = validOnly.value.map((r) => r.toId);
    expect(toIds).toContain(current);
    expect(toIds).toContain(lowConf);
    expect(toIds).not.toContain(former);
  }

  const confident = await relationRepo.findForEntities([a], workspaceId, {
    minConfidence: 0.8,
  });
  if (isOk(confident)) {
    const toIds = confident.value.map((r) => r.toId);
    expect(toIds).toContain(current);
    expect(toIds).not.toContain(lowConf);
  }
});

/** One edge fixture for the strength-ordered limit test. */
type StrengthEdge = { name: string; weight: number; confidence: number };

test("findForEntities limit keeps the strongest edges by weight × confidence", async () => {
  const workspaceId = await createTestWorkspace("relation-for-entities-limit");
  const a = await makeEntity(workspaceId, "A");
  const edges: StrengthEdge[] = [
    { name: "Weak", weight: 1, confidence: 0.3 }, // 0.3
    { name: "Strong", weight: 2, confidence: 0.6 }, // 1.2
    { name: "Plain", weight: 1, confidence: 1 }, // 1.0
  ];
  const names = new Map<string, string>();
  for (const edge of edges) {
    const to = await makeEntity(workspaceId, edge.name);
    names.set(to, edge.name);
    await relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId: a,
        toId: to,
        type: "KNOWS",
        weight: edge.weight,
        confidence: edge.confidence,
      }),
    );
  }

  const capped = await relationRepo.findForEntities([a], workspaceId, {}, 2);
  expect(isOk(capped)).toBe(true);
  if (isOk(capped)) {
    expect(capped.value.map((r) => names.get(r.toId))).toEqual([
      "Strong",
      "Plain",
    ]);
  }
});

test("findForEntities perEntityLimit stops a hub from starving the frontier", async () => {
  const workspaceId = await createTestWorkspace("relation-for-entities-hub");
  const hub = await makeEntity(workspaceId, "Hub");
  const leaf = await makeEntity(workspaceId, "Leaf");
  const link = async (fromId: string, name: string, weight: number) =>
    relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId,
        toId: await makeEntity(workspaceId, name),
        type: "KNOWS",
        weight,
        confidence: 1,
      }),
    );
  for (const name of ["H1", "H2", "H3"]) await link(hub, name, 5);
  await link(leaf, "L1", 1);

  const fair = await relationRepo.findForEntities(
    [hub, leaf],
    workspaceId,
    {},
    3,
    2,
  );
  expect(isOk(fair)).toBe(true);
  if (isOk(fair)) {
    expect(fair.value.filter((r) => r.fromId === hub)).toHaveLength(2);
    expect(fair.value.some((r) => r.fromId === leaf)).toBe(true);
  }
});

test("findForEntities validAt keeps expired edges out of the capped set", async () => {
  const workspaceId = await createTestWorkspace("relation-for-entities-valid");
  const a = await makeEntity(workspaceId, "A");
  const at = new Date("2026-06-01T00:00:00Z");
  const edge = async (name: string, weight: number, validTo?: Date) =>
    relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId: a,
        toId: await makeEntity(workspaceId, name),
        type: "KNOWS",
        weight,
        confidence: 1,
        validTo,
      }),
    );
  await edge("Expired", 9, new Date("2026-01-01T00:00:00Z"));
  await edge("Current", 1);

  const capped = await relationRepo.findForEntities(
    [a],
    workspaceId,
    { validAt: at },
    1,
  );
  expect(isOk(capped)).toBe(true);
  if (isOk(capped)) expect(capped.value).toHaveLength(1);
  if (isOk(capped)) expect(capped.value[0]?.validTo ?? null).toBeNull();
});
