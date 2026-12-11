import { afterAll, beforeAll, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import {
  ArtifactSchema,
  ChunkSchema,
  EntitySchema,
  EvidenceSchema,
  RelationSchema,
  SettingsSchema,
  unwrapOk,
} from "@renkonos/core";
import { SQL } from "bun";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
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

const { databaseUrl } = SettingsSchema.parse({});

// A single-connection client pins every statement to one backend, so a
// manual BEGIN/COMMIT spans calls and a blocked statement stays blocked on
// exactly that connection — the control the drizzle transaction() closure
// can't give us for interleaving two sessions.
const pinnedClient = (): SQL =>
  new SQL({ url: databaseUrl, max: 1, prepare: false });

/** Resolves true if `p` settles within `ms`, false if it's still pending. */
const settlesWithin = async (
  p: PromiseLike<unknown>,
  ms: number,
): Promise<boolean> =>
  Promise.race([
    Promise.resolve(p).then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ]);

async function seedEntity(
  workspaceId: string,
  id: string,
  name: string,
): Promise<void> {
  const r = await entityRepo.upsert(
    EntitySchema.parse({ id, workspaceId, name, type: "Person", aliases: [] }),
  );
  if (!isOk(r)) throw r.error;
}

async function seedChunk(workspaceId: string): Promise<string> {
  const artId = crypto.randomUUID();
  const chId = crypto.randomUUID();
  const a = await artifactRepo.create(
    ArtifactSchema.parse({
      id: artId,
      workspaceId,
      type: "text",
      title: "race fixture",
      content: "race fixture content",
      contentHash: `h-${crypto.randomUUID()}`,
    }),
  );
  if (!isOk(a)) throw a.error;
  const c = await chunkRepo.create(
    ChunkSchema.parse({
      id: chId,
      workspaceId,
      artifactId: artId,
      content: "race fixture content",
      index: 0,
    }),
  );
  if (!isOk(c)) throw c.error;
  return chId;
}

async function evidenceCount(workspaceId: string): Promise<number> {
  const sql = pinnedClient();
  try {
    const rows =
      await sql`SELECT count(*)::int AS n FROM evidence WHERE workspace_id = ${workspaceId}`;
    return Number((rows[0] as { n: number }).n);
  } finally {
    await sql.end();
  }
}

async function danglingEvidenceCount(workspaceId: string): Promise<number> {
  const sql = pinnedClient();
  try {
    const rows = await sql`
      SELECT count(*)::int AS n
      FROM evidence ev
      WHERE ev.workspace_id = ${workspaceId}
        AND ev.entity_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM entities e WHERE e.id = ev.entity_id)`;
    return Number((rows[0] as { n: number }).n);
  } finally {
    await sql.end();
  }
}

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

// Acceptance #1, ordering A: extraction is mid-flight (holds a write lock on
// the source row) when the merge starts. The merge's first statement is
// `SELECT ... FOR UPDATE`, so it must WAIT for the extraction to commit rather
// than racing ahead on a stale snapshot. Pre-fix, the merge read no evidence,
// deleted the source, and the evidence the extraction committed a moment later
// cascaded away. Post-fix the merge redirects the now-committed evidence.
test("merge waits for an in-flight extraction and redirects its evidence", async () => {
  const workspaceId = await createTestWorkspace("merge-race-wait");
  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  await seedEntity(workspaceId, sourceId, "Robert Smith");
  await seedEntity(workspaceId, targetId, "Bob Smith");
  await seedEntity(workspaceId, otherId, "Acme");
  const chunkId = await seedChunk(workspaceId);

  const extract = pinnedClient();
  const evId = crypto.randomUUID();
  const relId = crypto.randomUUID();
  let mergePromise: ReturnType<typeof entityRepo.mergeEntities> | undefined;
  try {
    await extract`BEGIN`;
    // Extraction re-touches the source entity (locks its row via DO UPDATE)…
    await extract`
      INSERT INTO entities (id, workspace_id, name, type, aliases, metadata)
      VALUES (${sourceId}, ${workspaceId}, 'Robert Smith', 'Person', '[]'::jsonb, '{}'::jsonb)
      ON CONFLICT (workspace_id, lower(name)) DO UPDATE SET updated_at = now()`;
    // …then writes a fresh relation + evidence against the source.
    await extract`
      INSERT INTO relations (id, workspace_id, from_id, to_id, type)
      VALUES (${relId}, ${workspaceId}, ${sourceId}, ${otherId}, 'WORKS_AT')`;
    await extract`
      INSERT INTO evidence (id, workspace_id, entity_id, chunk_id, metadata)
      VALUES (${evId}, ${workspaceId}, ${sourceId}, ${chunkId}, '{}'::jsonb)`;

    // Merge starts while extraction is still open — it must block.
    mergePromise = entityRepo.mergeEntities(sourceId, targetId, workspaceId);
    expect(await settlesWithin(mergePromise, 500)).toBe(false);

    await extract`COMMIT`;
  } finally {
    await extract.end();
  }

  const mergeResult = await mergePromise;
  expect(isOk(mergeResult)).toBe(true);

  // Source gone, zero evidence lost, the extraction's evidence now on target.
  expect(unwrapOk(await entityRepo.findById(sourceId, workspaceId))).toBeNull();
  expect(await evidenceCount(workspaceId)).toBe(1);
  expect(await danglingEvidenceCount(workspaceId)).toBe(0);

  const evAfter = pinnedClient();
  try {
    const rows =
      await evAfter`SELECT entity_id FROM evidence WHERE id = ${evId}`;
    expect((rows[0] as { entity_id: string }).entity_id).toBe(targetId);
  } finally {
    await evAfter.end();
  }

  // The extraction's relation was redirected onto the target.
  const rels = unwrapOk(
    await relationRepo.findAllForEntity(targetId, workspaceId),
  );
  expect(rels.some((r) => r.fromId === targetId && r.toId === otherId)).toBe(
    true,
  );
});

// Acceptance #1, ordering B (the task's framing): the merge holds the lock
// FIRST; a concurrent extraction upsert on the source blocks, then re-evaluates
// against the now-deleted source row. We drive the merge's critical section as
// raw SQL (mirroring mergeEntitiesInTx: lock lowest-uuid-first, then delete the
// source) because an atomic transaction() can't be paused from outside. This
// pins down WHICH path the blocked upsert takes.
test("blocked extraction upsert takes the INSERT path after the source is merged away", async () => {
  const workspaceId = await createTestWorkspace("merge-race-insert-path");
  const sourceId = crypto.randomUUID();
  const targetId = crypto.randomUUID();
  await seedEntity(workspaceId, sourceId, "Katherine Johnson");
  await seedEntity(workspaceId, targetId, "Kathy Johnson");
  const chunkId = await seedChunk(workspaceId);

  const merge = pinnedClient();
  const extract = pinnedClient();
  const freshId = crypto.randomUUID();
  const evId = crypto.randomUUID();
  try {
    // Merge locks both endpoints, lowest uuid first (mirrors mergeEntitiesInTx).
    await merge`BEGIN`;
    await merge`
      SELECT id FROM entities
      WHERE workspace_id = ${workspaceId} AND id IN (${sourceId}, ${targetId})
      ORDER BY id
      FOR UPDATE`;

    // Extraction upserts the source by natural key → blocks on the lock.
    await extract`BEGIN`;
    const upsertPromise = extract`
      INSERT INTO entities (id, workspace_id, name, type, aliases, metadata)
      VALUES (${freshId}, ${workspaceId}, 'Katherine Johnson', 'Person', '[]'::jsonb, '{}'::jsonb)
      ON CONFLICT (workspace_id, lower(name)) DO UPDATE SET updated_at = now()
      RETURNING id`;
    expect(await settlesWithin(upsertPromise, 500)).toBe(false);

    // Merge deletes the source and commits (the rest of the merge is elided;
    // the source-delete is the step that decides the conflict outcome).
    await merge`DELETE FROM entities WHERE workspace_id = ${workspaceId} AND id = ${sourceId}`;
    await merge`COMMIT`;

    // The conflicting row is gone, so ON CONFLICT re-evaluates to a plain
    // INSERT: the returned id is the extraction's freshly-minted uuid, NOT the
    // deleted source id — proof of the insert path (not a retriable failure).
    const upserted = (await upsertPromise) as { id: string }[];
    expect(upserted[0]?.id).toBe(freshId);
    expect(upserted[0]?.id).not.toBe(sourceId);

    // Evidence lands on the recreated (live) row and survives the commit.
    await extract`
      INSERT INTO evidence (id, workspace_id, entity_id, chunk_id, metadata)
      VALUES (${evId}, ${workspaceId}, ${freshId}, ${chunkId}, '{}'::jsonb)`;
    await extract`COMMIT`;
  } finally {
    await merge.end();
    await extract.end();
  }

  expect(await evidenceCount(workspaceId)).toBe(1);
  expect(await danglingEvidenceCount(workspaceId)).toBe(0);
  expect(
    unwrapOk(await entityRepo.findById(freshId, workspaceId)),
  ).not.toBeNull();
});

// Acceptance #2: two opposing merges. Deterministic lock order (both lock the
// lower uuid first) means they queue instead of deadlocking — one commits, the
// other finds an endpoint already deleted and fails cleanly.
test("opposing merges do not deadlock: one wins, one fails cleanly", async () => {
  const workspaceId = await createTestWorkspace("merge-race-deadlock");
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  await seedEntity(workspaceId, a, "Ada Lovelace");
  await seedEntity(workspaceId, b, "Augusta Ada King");
  await seedEntity(workspaceId, otherId, "Analytical Engine");

  // Give each endpoint a relation + evidence so a partial merge would be
  // visible. Distinct chunks per endpoint so the winner's relation-evidence
  // redirect doesn't collide on the (relation, chunk) unique key.
  for (const from of [a, b]) {
    const chunkId = await seedChunk(workspaceId);
    const relResult = await relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId: from,
        toId: otherId,
        type: "DESIGNED",
        metadata: {},
      }),
    );
    if (!isOk(relResult)) throw relResult.error;
    const evResult = await relationRepo.createEvidence(
      EvidenceSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        relationId: unwrapOk(relResult).id,
        chunkId,
      }),
    );
    if (!isOk(evResult)) throw evResult.error;
  }

  const [resAB, resBA] = await Promise.all([
    entityRepo.mergeEntities(a, b, workspaceId),
    entityRepo.mergeEntities(b, a, workspaceId),
  ]);

  const okCount = [resAB, resBA].filter(isOk).length;
  const errs = [resAB, resBA].filter(isErr);
  expect(okCount).toBe(1);
  expect(errs.length).toBe(1);
  // Clean domain failure, not a Postgres deadlock abort.
  const errMsg = errs[0] ? String(errs[0].error.message) : "";
  expect(errMsg).toContain("not found");
  expect(errMsg.toLowerCase()).not.toContain("deadlock");

  // Exactly one of the two endpoints survived; no partial state.
  const survivingA = unwrapOk(await entityRepo.findById(a, workspaceId));
  const survivingB = unwrapOk(await entityRepo.findById(b, workspaceId));
  expect([survivingA, survivingB].filter((e) => e !== null).length).toBe(1);
  expect(await danglingEvidenceCount(workspaceId)).toBe(0);
});
