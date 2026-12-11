import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EntitySchema,
  EvidenceSchema,
  RelationSchema,
  unwrapOk,
} from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import {
  CO_OCCURS_RELATION_TYPE,
  CoOccurrenceRepository,
} from "../repositories/co-occurrence";
import { EntityRepository } from "../repositories/entity";
import { RelationRepository } from "../repositories/relation";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();
const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();
const coOccurrenceRepo = new CoOccurrenceRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

type Seeded = {
  workspaceId: string;
  entities: { a: string; b: string; c: string };
  chunks: string[];
};

/**
 * Seeds: entities A, B, C and three chunks.
 *  - A and B co-mentioned in chunks 0 and 1 (2 shared → qualifies at min 2)
 *  - A and C co-mentioned only in chunk 0 (1 shared → below threshold)
 *  - B and C co-mentioned in chunks 0 and 1 BUT joined by an explicit
 *    relation → excluded from inference
 */
async function seedCoOccurrence(tag: string): Promise<Seeded> {
  const workspaceId = await createTestWorkspace(`cooccur-${tag}`);
  const artifactId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artifactId,
      workspaceId,
      type: "text",
      title: "co-occurrence seed",
      content: "seed",
      contentHash: `h-cooccur-${tag}`,
    }),
  );
  const chunkIds = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [index, id] of chunkIds.entries()) {
    await chunkRepo.create(
      ChunkSchema.parse({
        id,
        workspaceId,
        artifactId,
        content: `chunk ${index}`,
        index,
      }),
    );
  }
  const ids = { a: "", b: "", c: "" };
  for (const name of ["A", "B", "C"] as const) {
    const upserted = await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name: `Entity ${name}`,
        type: "Concept",
      }),
    );
    ids[name.toLowerCase() as "a" | "b" | "c"] = unwrapOk(upserted).id;
  }
  const mentions: Array<[entityId: string, chunkId: string]> = [
    [ids.a, chunkIds[0] as string],
    [ids.a, chunkIds[1] as string],
    [ids.b, chunkIds[0] as string],
    [ids.b, chunkIds[1] as string],
    [ids.c, chunkIds[0] as string],
  ];
  for (const [entityId, chunkId] of mentions) {
    await relationRepo.createEvidence(
      EvidenceSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        entityId,
        chunkId,
      }),
    );
  }
  // Explicit relation B -> C: even though they share chunk 0, the pair is
  // excluded from inference.
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: ids.b,
      toId: ids.c,
      type: "RELATES_TO",
    }),
  );
  return { workspaceId, entities: ids, chunks: chunkIds };
}

async function coOccursBetween(workspaceId: string, aId: string, bId: string) {
  const [forward, backward] = await Promise.all([
    relationRepo.findBetween(aId, bId, workspaceId),
    relationRepo.findBetween(bId, aId, workspaceId),
  ]);
  return [...unwrapOk(forward), ...unwrapOk(backward)].filter(
    (r) => r.type === CO_OCCURS_RELATION_TYPE,
  );
}

test("sweep infers CO_OCCURS for co-mentioned pairs, skips explicit and weak pairs", async () => {
  const { workspaceId, entities } = await seedCoOccurrence("infer");

  const summary = unwrapOk(await coOccurrenceRepo.sweep(workspaceId));
  expect(summary.pairs).toBe(1);
  expect(summary.upserted).toBe(1);
  expect(summary.pruned).toBe(0);

  const abEdges = await coOccursBetween(workspaceId, entities.a, entities.b);
  expect(abEdges).toHaveLength(1);
  const edge = abEdges[0];
  expect(edge?.metadata).toMatchObject({
    inferred: true,
    cooccurrenceCount: 2,
  });

  // Evidence for the inferred edge = the shared chunks.
  const edgeEvidence = unwrapOk(
    await relationRepo.findEvidenceFor(edge?.id as string, workspaceId),
  );
  expect(edgeEvidence).toHaveLength(2);

  // A-C below threshold, B-C explicit: no inferred edges.
  expect(
    await coOccursBetween(workspaceId, entities.a, entities.c),
  ).toHaveLength(0);
  expect(
    await coOccursBetween(workspaceId, entities.b, entities.c),
  ).toHaveLength(0);
});

test("sweep is idempotent across re-runs", async () => {
  const { workspaceId, entities } = await seedCoOccurrence("idem");

  const first = unwrapOk(await coOccurrenceRepo.sweep(workspaceId));
  const second = unwrapOk(await coOccurrenceRepo.sweep(workspaceId));
  expect(first.upserted).toBe(1);
  expect(second).toEqual({ pairs: 1, upserted: 1, pruned: 0 });

  const abEdges = await coOccursBetween(workspaceId, entities.a, entities.b);
  expect(abEdges).toHaveLength(1);
});

test("sweep prunes inferred edges that lose support or gain an explicit relation", async () => {
  const seeded = await seedCoOccurrence("prune");
  const { workspaceId, entities } = seeded;
  unwrapOk(await coOccurrenceRepo.sweep(workspaceId));
  expect(
    await coOccursBetween(workspaceId, entities.a, entities.b),
  ).toHaveLength(1);

  // An explicit relation between A and B appears (e.g. a later extraction):
  // the pair no longer qualifies and the inferred edge must be pruned.
  await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: entities.a,
      toId: entities.b,
      type: "WORKS_WITH",
    }),
  );
  const afterExplicit = unwrapOk(await coOccurrenceRepo.sweep(workspaceId));
  expect(afterExplicit.pairs).toBe(0);
  expect(afterExplicit.pruned).toBe(1);
  expect(
    await coOccursBetween(workspaceId, entities.a, entities.b),
  ).toHaveLength(0);
  const remaining = unwrapOk(
    await relationRepo.findBetween(entities.a, entities.b, workspaceId),
  );
  expect(remaining).toEqual([expect.objectContaining({ type: "WORKS_WITH" })]);
});

test("sweep respects a higher minSharedChunks threshold", async () => {
  const { workspaceId } = await seedCoOccurrence("threshold");
  const summary = unwrapOk(
    await coOccurrenceRepo.sweep(workspaceId, { minSharedChunks: 3 }),
  );
  expect(summary).toEqual({ pairs: 0, upserted: 0, pruned: 0 });
});
