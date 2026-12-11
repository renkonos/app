import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isOk } from "@onrails/result";
import {
  ArtifactSchema,
  ChunkSchema,
  EntitySchema,
  SettingsSchema,
} from "@renkonos/core";
import { SQL } from "bun";
import { resolveMigrationsFolder } from "../migrations-dir";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import { EntityRepository } from "../repositories/entity";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const entityRepo = new EntityRepository();
const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();

const { databaseUrl } = SettingsSchema.parse({});
const pinnedClient = (): SQL =>
  new SQL({ url: databaseUrl, max: 1, prepare: false });

/** Mirror the persist path's whitespace normalization (case preserved). */
const normalizeWhitespace = (s: string): string =>
  s.trim().replace(/\s+/g, " ");

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("upsert folds case: one row, first writer's casing kept", async () => {
  const workspaceId = await createTestWorkspace("canon-case");
  // "Anthropic" then " anthropic" then "ANTHROPIC": whitespace is normalized
  // upstream (persist), case is folded by the (workspace_id, lower(name))
  // expression index.
  for (const raw of ["Anthropic", " anthropic", "ANTHROPIC"]) {
    const r = await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name: normalizeWhitespace(raw),
        type: "Organization",
      }),
    );
    if (!isOk(r)) throw r.error;
  }

  const sql = pinnedClient();
  try {
    const rows = await sql`
      SELECT name FROM entities
      WHERE workspace_id = ${workspaceId} AND lower(name) = 'anthropic'`;
    expect(rows.length).toBe(1);
    expect((rows[0] as { name: string }).name).toBe("Anthropic");
  } finally {
    await sql.end();
  }
});

test("case-duplicate raw insert violates the swapped unique index", async () => {
  const workspaceId = await createTestWorkspace("canon-constraint");
  const first = await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name: "Acme",
      type: "Organization",
    }),
  );
  if (!isOk(first)) throw first.error;

  const sql = pinnedClient();
  try {
    // Raw insert bypasses ON CONFLICT, so a case-variant must be rejected by
    // entities_workspace_lower_name_unique. Wrap in a thunk: a bare bun `Query`
    // is lazy and `expect(...).rejects` never drives it, so it would hang.
    const attempt = async () =>
      sql`
        INSERT INTO entities (id, workspace_id, name, type)
        VALUES (${crypto.randomUUID()}, ${workspaceId}, 'acme', 'Organization')`;
    await expect(attempt()).rejects.toThrow();
  } finally {
    await sql.end();
  }
});

test("migration merges case-duplicates into the row with more relations", async () => {
  // Replays migration 0006 end-to-end against seeded case-duplicates: restore
  // the pre-0006 state (plain unique constraint), seed the collision, run the
  // real migration SQL, assert the merge. Everything runs on one pinned
  // connection under a manual transaction that is always rolled back, so the
  // live schema is untouched.
  const workspaceId = await createTestWorkspace("canon-merge");

  // Chunks live outside the rolled-back tx (committed) so evidence FKs resolve.
  const chunkA = await seedChunk(workspaceId);
  const chunkB = await seedChunk(workspaceId);

  const acme = crypto.randomUUID(); // target: 3 relations, casing "Acme"
  const acmeLower = crypto.randomUUID(); // loser: 2 relations, "acme " (trailing ws)
  const other1 = crypto.randomUUID();
  const other2 = crypto.randomUUID();
  const other3 = crypto.randomUUID();
  const other4 = crypto.randomUUID();

  const migrationSql = readFileSync(
    join(resolveMigrationsFolder(), "0006_rare_wallow.sql"),
    "utf8",
  );
  const statements = migrationSql
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const sql = pinnedClient();
  try {
    await sql.unsafe("BEGIN");
    // Restore pre-0006 schema state within the tx.
    await sql.unsafe('DROP INDEX "entities_workspace_lower_name_unique"');
    await sql.unsafe(
      'ALTER TABLE "entities" ADD CONSTRAINT "entities_workspace_name_unique" UNIQUE ("workspace_id", "name")',
    );

    // Seed collision. Names differ only by case + trailing whitespace, so the
    // old (workspace_id, name) constraint permits both.
    await sql`INSERT INTO entities (id, workspace_id, name, type) VALUES
      (${acme}, ${workspaceId}, 'Acme', 'Organization'),
      (${acmeLower}, ${workspaceId}, 'acme ', 'Organization'),
      (${other1}, ${workspaceId}, 'One', 'Organization'),
      (${other2}, ${workspaceId}, 'Two', 'Organization'),
      (${other3}, ${workspaceId}, 'Three', 'Organization'),
      (${other4}, ${workspaceId}, 'Four', 'Organization')`;

    const rid = () => crypto.randomUUID();
    // Acme: 3 relations. acme: 2, one of which collides with an Acme edge.
    await sql`INSERT INTO relations (id, workspace_id, from_id, to_id, type) VALUES
      (${rid()}, ${workspaceId}, ${acme}, ${other1}, 'KNOWS'),
      (${rid()}, ${workspaceId}, ${acme}, ${other2}, 'KNOWS'),
      (${rid()}, ${workspaceId}, ${acme}, ${other3}, 'KNOWS'),
      (${rid()}, ${workspaceId}, ${acmeLower}, ${other1}, 'KNOWS'),
      (${rid()}, ${workspaceId}, ${acmeLower}, ${other4}, 'KNOWS')`;

    // Evidence: Acme+chunkA, acme+chunkA (collides -> dedup), acme+chunkB (redirect).
    await sql`INSERT INTO evidence (id, workspace_id, entity_id, chunk_id) VALUES
      (${crypto.randomUUID()}, ${workspaceId}, ${acme}, ${chunkA}),
      (${crypto.randomUUID()}, ${workspaceId}, ${acmeLower}, ${chunkA}),
      (${crypto.randomUUID()}, ${workspaceId}, ${acmeLower}, ${chunkB})`;

    for (const stmt of statements) {
      await sql.unsafe(stmt);
    }

    // Exactly one entity survives, keeping the target's display casing.
    const entityRows = await sql`
      SELECT id, name FROM entities
      WHERE workspace_id = ${workspaceId} AND lower(name) = 'acme'`;
    expect(entityRows.length).toBe(1);
    expect((entityRows[0] as { name: string }).name).toBe("Acme");
    expect((entityRows[0] as { id: string }).id).toBe(acme);

    // Loser's name folded into the target's aliases.
    const aliasRows = await sql`
      SELECT aliases FROM entities WHERE id = ${acme}`;
    expect((aliasRows[0] as { aliases: string[] }).aliases).toContain("acme");

    // All relations now originate from the target; the collision collapsed
    // (One,Two,Three,Four = 4 distinct edges, not 5).
    const relRows = await sql`
      SELECT from_id, to_id FROM relations WHERE workspace_id = ${workspaceId}`;
    expect(relRows.length).toBe(4);
    for (const r of relRows as { from_id: string }[]) {
      expect(r.from_id).toBe(acme);
    }

    // Evidence redirected, none lost: both source chunks present, collision
    // on chunkA deduped to one row.
    const evRows = await sql`
      SELECT chunk_id FROM evidence
      WHERE workspace_id = ${workspaceId} AND entity_id = ${acme}
      ORDER BY chunk_id`;
    expect(evRows.length).toBe(2);
    const chunks = (evRows as { chunk_id: string }[]).map((r) => r.chunk_id);
    expect(chunks.sort()).toEqual([chunkA, chunkB].sort());

    // Constraint swapped: the case-folded expression index is back.
    const idxRows = await sql`
      SELECT 1 FROM pg_indexes
      WHERE tablename = 'entities'
        AND indexname = 'entities_workspace_lower_name_unique'`;
    expect(idxRows.length).toBe(1);
  } finally {
    await sql.unsafe("ROLLBACK");
    await sql.end();
  }
});

async function seedChunk(workspaceId: string): Promise<string> {
  const artId = crypto.randomUUID();
  const chId = crypto.randomUUID();
  const a = await artifactRepo.create(
    ArtifactSchema.parse({
      id: artId,
      workspaceId,
      type: "text",
      title: "canon fixture",
      content: "canon fixture content",
      contentHash: `h-${crypto.randomUUID()}`,
    }),
  );
  if (!isOk(a)) throw a.error;
  const c = await chunkRepo.create(
    ChunkSchema.parse({
      id: chId,
      workspaceId,
      artifactId: artId,
      content: "canon fixture content",
      index: 0,
    }),
  );
  if (!isOk(c)) throw c.error;
  return chId;
}
