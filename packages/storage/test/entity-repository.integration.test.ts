import { afterAll, beforeAll, expect, test } from "bun:test";
import { fromNullable, isSome } from "@onrails/maybe";
import { isOk } from "@onrails/result";
import {
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EntitySchema,
  EvidenceSchema,
  RelationSchema,
  unwrapOk,
} from "@renkonos/core";
import { getDb } from "../index";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import {
  EntityRepository,
  upsertEntityRow,
  upsertEntityRows,
} from "../repositories/entity";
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

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("mergeEntities consolidates aliases and redirects relations", async () => {
  const workspaceId = await createTestWorkspace("merge-test");
  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();
  const otherId = crypto.randomUUID();

  // 1. Seed Entities
  await entityRepo.upsert(
    EntitySchema.parse({
      id: sourceId,
      workspaceId,
      name: "Alice Smith",
      type: "Person",
      aliases: ["A. Smith"],
    }),
  );

  await entityRepo.upsert(
    EntitySchema.parse({
      id: targetId,
      workspaceId,
      name: "Alice",
      type: "Person",
      aliases: ["Al"],
    }),
  );

  await entityRepo.upsert(
    EntitySchema.parse({
      id: otherId,
      workspaceId,
      name: "Bob",
      type: "Person",
    }),
  );

  // 2. Seed Relation for Source
  const relId = crypto.randomUUID();
  await relationRepo.upsert(
    RelationSchema.parse({
      id: relId,
      workspaceId,
      fromId: sourceId,
      toId: otherId,
      type: "KNOWS",
    }),
  );

  // 3. Seed Evidence for Source
  const artId = crypto.randomUUID();
  const chId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artId,
      workspaceId,
      type: "text",
      title: "Evidence",
      content: "Alice Smith knows Bob",
      contentHash: "h-merge-1",
    }),
  );
  await chunkRepo.create(
    ChunkSchema.parse({
      id: chId,
      workspaceId,
      artifactId: artId,
      content: "Alice Smith knows Bob",
      index: 0,
    }),
  );
  await relationRepo.createEvidence(
    EvidenceSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      entityId: sourceId,
      chunkId: chId,
    }),
  );

  // 4. Perform Merge
  const mergeResult = await entityRepo.mergeEntities(
    sourceId,
    targetId,
    workspaceId,
  );
  expect(isOk(mergeResult)).toBe(true);

  // 5. Verify Results
  const sourceFind = await entityRepo.findById(sourceId, workspaceId);
  expect(unwrapOk(sourceFind)).toBeNull();

  const targetFind = await entityRepo.findById(targetId, workspaceId);
  expect(isOk(targetFind)).toBe(true);
  const target = unwrapOk(targetFind);
  expect(target?.name).toBe("Alice");
  expect(target?.aliases).toContain("Alice Smith");
  expect(target?.aliases).toContain("A. Smith");
  expect(target?.aliases).toContain("Al");

  // 6. Verify Relation Redirection
  const relationsResult = await relationRepo.findAllForEntity(
    targetId,
    workspaceId,
  );
  const relations = unwrapOk(relationsResult);
  expect(relations.length).toBe(1);
  const firstRel = fromNullable(relations[0]);
  expect(isSome(firstRel)).toBe(true);
  if (isSome(firstRel)) {
    expect(firstRel.value.fromId).toBe(targetId);
  }

  // 7. Verify Evidence Redirection
  const evidencesResult = await relationRepo.findEvidenceFor(
    targetId,
    workspaceId,
  );
  const evidences = unwrapOk(evidencesResult);
  expect(evidences.length).toBe(1);
  const firstEv = fromNullable(evidences[0]);
  expect(isSome(firstEv)).toBe(true);
  if (isSome(firstEv)) {
    expect(firstEv.value.entityId).toBe(targetId);
  }
});

test("findByName matches aliases", async () => {
  const workspaceId = await createTestWorkspace("alias-test");
  const id = crypto.randomUUID();

  await entityRepo.upsert(
    EntitySchema.parse({
      id,
      workspaceId,
      name: "OpenAI",
      type: "Organization",
      aliases: ["OAI"],
    }),
  );

  const match = await entityRepo.findByName("OAI", workspaceId);
  expect(isOk(match)).toBe(true);
  expect(unwrapOk(match)?.name).toBe("OpenAI");
});

test("findByName alias match stays inside the workspace", async () => {
  const owner = await createTestWorkspace("alias-owner");
  const other = await createTestWorkspace("alias-other");

  await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId: owner,
      name: "Anthropic",
      type: "Organization",
      aliases: ["ANT"],
    }),
  );

  const match = await entityRepo.findByName("ANT", other);
  expect(isOk(match)).toBe(true);
  expect(unwrapOk(match)).toBeNull();
});

test("mergeEntities collapses duplicate redirected relations", async () => {
  const workspaceId = await createTestWorkspace("merge-dup-rel");
  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();
  const otherId = crypto.randomUUID();

  for (const [id, name] of [
    [sourceId, "Alice Smith"],
    [targetId, "Alice"],
    [otherId, "Bob"],
  ] as const) {
    await entityRepo.upsert(
      EntitySchema.parse({
        id,
        workspaceId,
        name,
        type: "Person",
        aliases: [],
      }),
    );
  }

  const sourceRel = await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: sourceId,
      toId: otherId,
      type: "KNOWS",
      metadata: { source: "source" },
    }),
  );
  const targetRel = await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: targetId,
      toId: otherId,
      type: "KNOWS",
      metadata: { source: "target" },
    }),
  );
  expect(isOk(sourceRel)).toBe(true);
  expect(isOk(targetRel)).toBe(true);

  const artId = crypto.randomUUID();
  const chId = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id: artId,
      workspaceId,
      type: "text",
      title: "Duplicate edge evidence",
      content: "Alice Smith knows Bob",
      contentHash: `h-${crypto.randomUUID()}`,
    }),
  );
  await chunkRepo.create(
    ChunkSchema.parse({
      id: chId,
      workspaceId,
      artifactId: artId,
      content: "Alice Smith knows Bob",
      index: 0,
    }),
  );
  await relationRepo.createEvidence(
    EvidenceSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      relationId: unwrapOk(sourceRel).id,
      chunkId: chId,
    }),
  );

  const mergeResult = await entityRepo.mergeEntities(
    sourceId,
    targetId,
    workspaceId,
  );
  expect(isOk(mergeResult)).toBe(true);

  const relationsAfter = await relationRepo.findBetween(
    targetId,
    otherId,
    workspaceId,
  );
  expect(isOk(relationsAfter)).toBe(true);
  expect(unwrapOk(relationsAfter).length).toBe(1);
  expect(unwrapOk(relationsAfter)[0]?.id).toBe(unwrapOk(targetRel).id);

  const evidenceAfter = await relationRepo.findEvidenceFor(
    unwrapOk(targetRel).id,
    workspaceId,
  );
  expect(isOk(evidenceAfter)).toBe(true);
  expect(unwrapOk(evidenceAfter).length).toBe(1);
});

test("mergeEntities drops source-target self-loop relations", async () => {
  const workspaceId = await createTestWorkspace("merge-self-loop");
  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();

  for (const [id, name] of [
    [sourceId, "Acme Inc"],
    [targetId, "Acme"],
  ] as const) {
    await entityRepo.upsert(
      EntitySchema.parse({
        id,
        workspaceId,
        name,
        type: "Organization",
        aliases: [],
      }),
    );
  }

  const loopRel = await relationRepo.upsert(
    RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      fromId: sourceId,
      toId: targetId,
      type: "SAME_AS",
      metadata: {},
    }),
  );
  expect(isOk(loopRel)).toBe(true);

  const mergeResult = await entityRepo.mergeEntities(
    sourceId,
    targetId,
    workspaceId,
  );
  expect(isOk(mergeResult)).toBe(true);

  const relationsAfter = await relationRepo.findAllForEntity(
    targetId,
    workspaceId,
  );
  expect(isOk(relationsAfter)).toBe(true);
  expect(unwrapOk(relationsAfter)).toEqual([]);
});

test("findByAlias returns all entities with the given alias", async () => {
  const workspaceId = await createTestWorkspace("find-by-alias");
  const idA = crypto.randomUUID();
  const idB = crypto.randomUUID();
  const idC = crypto.randomUUID();

  await entityRepo.upsert(
    EntitySchema.parse({
      id: idA,
      workspaceId,
      name: "Anthropic",
      type: "Organization",
      aliases: ["anthropic.com", "ANTHROPIC"],
    }),
  );

  await entityRepo.upsert(
    EntitySchema.parse({
      id: idB,
      workspaceId,
      name: "Anthropic Inc.",
      type: "Organization",
      aliases: ["ANTHROPIC", "Anthropic PBC"],
    }),
  );

  await entityRepo.upsert(
    EntitySchema.parse({
      id: idC,
      workspaceId,
      name: "Other",
      type: "Organization",
      aliases: ["other-co"],
    }),
  );

  const matches = await entityRepo.findByAlias("ANTHROPIC", workspaceId);
  expect(isOk(matches)).toBe(true);
  const list = unwrapOk(matches);
  expect(list.length).toBe(2);
  const names = list.map((e) => e.name).sort();
  expect(names).toEqual(["Anthropic", "Anthropic Inc."]);
});

test("findByAlias scopes by profile", async () => {
  const profileA = await createTestWorkspace("alias-scope-a");
  const profileB = await createTestWorkspace("alias-scope-b");
  const aliasShared = "shared-alias";

  await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId: profileA,
      name: "ProfA Entity",
      type: "Person",
      aliases: [aliasShared],
    }),
  );

  await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId: profileB,
      name: "ProfB Entity",
      type: "Person",
      aliases: [aliasShared],
    }),
  );

  const inA = await entityRepo.findByAlias(aliasShared, profileA);
  expect(isOk(inA)).toBe(true);
  expect(unwrapOk(inA).length).toBe(1);
  expect(unwrapOk(inA)[0]?.name).toBe("ProfA Entity");
});

test("upsert dedupes parallel inserts of the same (profile, name) — no race", async () => {
  // Pre-fix: extraction did findByName -> insert(uuid). Two parallel callers
  // each saw null and inserted, producing duplicate entities. Post-fix the
  // ON CONFLICT (workspace_id, lower(name)) target serializes the second insert into
  // an UPDATE returning the canonical row.
  const workspaceId = await createTestWorkspace("race-test");
  const name = "Race Subject";

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      entityRepo.upsert(
        EntitySchema.parse({
          id: crypto.randomUUID(),
          workspaceId,
          name,
          type: "Person",
          aliases: [],
        }),
      ),
    ),
  );

  expect(results.every((r) => isOk(r))).toBe(true);
  const ids = new Set(results.map((r) => unwrapOk(r).id));
  expect(ids.size).toBe(1);

  const all = await entityRepo.listForWorkspace(workspaceId);
  expect(isOk(all)).toBe(true);
  expect(unwrapOk(all).length).toBe(1);
});

test("relation upsert dedupes parallel inserts of the same edge — no race", async () => {
  // Same race the entity dedup test pins, but for relations: parallel
  // extractions of "Bob WORKS_ON Project Alpha" must converge on one row.
  const workspaceId = await createTestWorkspace("rel-race");
  const fromId = crypto.randomUUID();
  const toId = crypto.randomUUID();
  await entityRepo.upsert(
    EntitySchema.parse({
      id: fromId,
      workspaceId,
      name: "Bob",
      type: "Person",
      aliases: [],
    }),
  );
  await entityRepo.upsert(
    EntitySchema.parse({
      id: toId,
      workspaceId,
      name: "Project Alpha",
      type: "Project",
      aliases: [],
    }),
  );

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      relationRepo.upsert(
        RelationSchema.parse({
          id: crypto.randomUUID(),
          workspaceId,
          fromId,
          toId,
          type: "WORKS_ON",
          metadata: {},
        }),
      ),
    ),
  );

  expect(results.every((r) => isOk(r))).toBe(true);
  const ids = new Set(results.map((r) => unwrapOk(r).id));
  expect(ids.size).toBe(1);

  const found = await relationRepo.findBetween(fromId, toId, workspaceId);
  expect(isOk(found)).toBe(true);
  expect(unwrapOk(found).length).toBe(1);
});

test("searchSimilar returns nearest neighbors by cosine distance", async () => {
  const workspaceId = await createTestWorkspace("sim-search");
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const c = crypto.randomUUID();

  // Seed a stable, low-dimensional-feel synthetic embedding: same direction
  // across [a, b], opposite for c. Vectors are EMBEDDING_DIMENSION-dim so we just stuff the
  // distinguishing component into the first slot.
  const vecA = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? 1 : 0,
  );
  const vecB = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? 0.95 : 0.01,
  );
  const vecC = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? -1 : 0,
  );

  for (const [id, name, vec] of [
    [a, "Alpha", vecA],
    [b, "Alpha Inc", vecB],
    [c, "Zeta", vecC],
  ] as const) {
    await entityRepo.upsert(
      EntitySchema.parse({
        id,
        workspaceId,
        name,
        type: "Organization",
        aliases: [],
      }),
    );
    await entityRepo.updateEmbedding(id, workspaceId, vec);
  }

  const result = await entityRepo.searchSimilar(vecA, workspaceId, {
    excludeId: a,
    maxDistance: 0.5,
  });
  expect(isOk(result)).toBe(true);
  const hits = unwrapOk(result);
  // a is excluded; b is near; c is opposite (distance ~2) and filtered.
  expect(hits.map((h) => h.id)).toEqual([b]);
  expect(hits[0]?.distance).toBeLessThan(0.1);
});

test("findSimilarPairs returns dedup'd pairs sorted by distance", async () => {
  const workspaceId = await createTestWorkspace("sim-pairs");
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const c = crypto.randomUUID();

  const near1 = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? 1 : 0,
  );
  const near2 = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? 0.99 : 0,
  );
  const far = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? -1 : 0,
  );

  for (const [id, name, vec] of [
    [a, "JFK", near1],
    [b, "John F Kennedy", near2],
    [c, "Unrelated", far],
  ] as const) {
    await entityRepo.upsert(
      EntitySchema.parse({
        id,
        workspaceId,
        name,
        type: "Person",
        aliases: [],
      }),
    );
    await entityRepo.updateEmbedding(id, workspaceId, vec);
  }

  const result = await entityRepo.findSimilarPairs(workspaceId, {
    maxDistance: 0.2,
  });
  expect(isOk(result)).toBe(true);
  const pairs = unwrapOk(result);
  expect(pairs.length).toBe(1);
  const [aId, bId] = [pairs[0]?.aId, pairs[0]?.bId].sort() as [string, string];
  expect([aId, bId].sort()).toEqual([a, b].sort());
  expect(pairs[0]?.distance).toBeLessThan(0.05);
});

test("upsert preserves existing aliases on conflict", async () => {
  // Aliases are owned by the resolution flow, not the extractor. A
  // re-extraction that produces the same name with no aliases must NOT
  // wipe whatever aliases the resolution service has accumulated.
  const workspaceId = await createTestWorkspace("alias-preserve");
  const name = "Anthropic";

  await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      type: "Organization",
      aliases: ["anthropic.com", "ANTHROPIC"],
    }),
  );

  const reUpsert = await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      type: "Organization",
      aliases: [],
    }),
  );

  expect(isOk(reUpsert)).toBe(true);
  const persisted = unwrapOk(reUpsert);
  expect(persisted.aliases.sort()).toEqual(["ANTHROPIC", "anthropic.com"]);
});

test("upsert: a placeholder 'Unknown'/{} re-upsert does not clobber a real type/metadata", async () => {
  // Relation-endpoint placeholders (see extraction-persist.ts) can be
  // upserted after the real entity is already on file — that must not
  // regress a known type/metadata back to the placeholder.
  const workspaceId = await createTestWorkspace("unknown-no-clobber");
  const name = "Dario Amodei";

  await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      type: "Person",
      metadata: { role: "CEO" },
    }),
  );

  const reUpsert = await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      type: "Unknown",
      metadata: {},
    }),
  );

  expect(isOk(reUpsert)).toBe(true);
  const persisted = unwrapOk(reUpsert);
  expect(persisted.type).toBe("Person");
  expect(persisted.metadata).toEqual({ role: "CEO" });
});

test("upsert: a NEW real type/metadata still overrides the existing row", async () => {
  const workspaceId = await createTestWorkspace("real-type-updates");
  const name = "Claude";

  await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      type: "Unknown",
      metadata: {},
    }),
  );

  const reUpsert = await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      type: "Tool",
      metadata: { vendor: "Anthropic" },
    }),
  );

  expect(isOk(reUpsert)).toBe(true);
  const persisted = unwrapOk(reUpsert);
  expect(persisted.type).toBe("Tool");
  expect(persisted.metadata).toEqual({ vendor: "Anthropic" });
});

test("findByNameSearch matches a shared lexeme via the stored name_tsv", async () => {
  const workspaceId = await createTestWorkspace("name-fts");
  const turing = crypto.randomUUID();
  for (const [id, name] of [
    [turing, "Alan Turing"],
    [crypto.randomUUID(), "Bletchley Park"],
  ] as const) {
    await entityRepo.upsert(
      EntitySchema.parse({
        id,
        workspaceId,
        name,
        type: "Person",
        aliases: [],
      }),
    );
  }
  const result = await entityRepo.findByNameSearch(
    "who was turing",
    workspaceId,
  );
  expect(isOk(result)).toBe(true);
  const hits = unwrapOk(result);
  expect(hits.map((h) => h.id)).toEqual([turing]);
  expect(hits[0]).not.toHaveProperty("embedding");
  expect(hits[0]).not.toHaveProperty("nameTsv");
});

test("upsertEntityRows reports hasEmbedding without returning the vector", async () => {
  const workspaceId = await createTestWorkspace("upsert-has-embedding");
  const id = crypto.randomUUID();
  const entity = EntitySchema.parse({
    id,
    workspaceId,
    name: "Embedded Co",
    type: "Organization",
    aliases: [],
  });
  const [first] = await upsertEntityRows(getDb(), [entity]);
  expect(first?.hasEmbedding).toBe(false);
  await entityRepo.updateEmbedding(
    id,
    workspaceId,
    Array.from({ length: EMBEDDING_DIMENSION }, (_, i) => (i === 0 ? 1 : 0)),
  );
  const again = await upsertEntityRow(getDb(), entity);
  expect(again.hasEmbedding).toBe(true);
  expect(unwrapOk(await entityRepo.findById(id, workspaceId))).toEqual(
    again.entity,
  );
});
