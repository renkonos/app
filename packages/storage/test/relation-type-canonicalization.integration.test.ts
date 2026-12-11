import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isOk } from "@onrails/result";
import { ArtifactSchema, ChunkSchema, SettingsSchema } from "@renkonos/core";
import { SQL } from "bun";
import { resolveMigrationsFolder } from "../migrations-dir";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();

const { databaseUrl } = SettingsSchema.parse({});
const pinnedClient = (): SQL =>
  new SQL({ url: databaseUrl, max: 1, prepare: false });

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("migration 0007 folds relation type collisions onto the higher-weight row and lower-cases non-colliding types", async () => {
  // Replays migration 0007 end-to-end against seeded duplicates: seed the
  // pre-migration state (raw type strings the plain unique constraint on
  // (workspace_id, from_id, to_id, type) still permits since they differ by
  // case), run the real migration SQL, assert the merge. Runs on one pinned
  // connection under a manual transaction that is always rolled back, so the
  // live schema/data is untouched.
  const workspaceId = await createTestWorkspace("relation-type-canon");

  // Chunks live outside the rolled-back tx (committed) so evidence FKs resolve.
  const chunkA = await seedChunk(workspaceId);
  const chunkB = await seedChunk(workspaceId);

  const alice = crypto.randomUUID();
  const acme = crypto.randomUUID();
  const bob = crypto.randomUUID();
  const widget = crypto.randomUUID();

  const loserRel = crypto.randomUUID(); // "WORKS_AT", weight 1
  const keeperRel = crypto.randomUUID(); // "works_at", weight 5
  const usesRel = crypto.randomUUID(); // "USES", non-colliding

  const migrationSql = readFileSync(
    join(
      resolveMigrationsFolder(),
      "0007_backfill_relation_type_snake_case.sql",
    ),
    "utf8",
  );
  const statements = migrationSql
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const sql = pinnedClient();
  try {
    await sql.unsafe("BEGIN");

    await sql`INSERT INTO entities (id, workspace_id, name, type) VALUES
      (${alice}, ${workspaceId}, 'Alice', 'Person'),
      (${acme}, ${workspaceId}, 'Acme', 'Organization'),
      (${bob}, ${workspaceId}, 'Bob', 'Person'),
      (${widget}, ${workspaceId}, 'Widget', 'Tool')`;

    // Collision: same endpoints, types differ only by case, distinct weights.
    // Non-collision: distinct endpoints, already-canonical-shaped type.
    await sql`INSERT INTO relations (id, workspace_id, from_id, to_id, type, weight) VALUES
      (${loserRel}, ${workspaceId}, ${alice}, ${acme}, 'WORKS_AT', 1),
      (${keeperRel}, ${workspaceId}, ${alice}, ${acme}, 'works_at', 5),
      (${usesRel}, ${workspaceId}, ${bob}, ${widget}, 'USES', 1)`;

    // Evidence: keeper+chunkA, loser+chunkA (collides -> dedup), loser+chunkB
    // (distinct -> redirect).
    await sql`INSERT INTO evidence (id, workspace_id, relation_id, chunk_id) VALUES
      (${crypto.randomUUID()}, ${workspaceId}, ${keeperRel}, ${chunkA}),
      (${crypto.randomUUID()}, ${workspaceId}, ${loserRel}, ${chunkA}),
      (${crypto.randomUUID()}, ${workspaceId}, ${loserRel}, ${chunkB})`;

    for (const stmt of statements) {
      await sql.unsafe(stmt);
    }

    // Loser is gone; keeper survives under the normalized type.
    const relRows = await sql`
      SELECT id, type, weight FROM relations
      WHERE workspace_id = ${workspaceId} AND from_id = ${alice} AND to_id = ${acme}`;
    expect(relRows.length).toBe(1);
    expect((relRows[0] as { id: string }).id).toBe(keeperRel);
    expect((relRows[0] as { type: string }).type).toBe("works_at");
    expect((relRows[0] as { weight: number }).weight).toBe(5);

    // Non-colliding row: normalized in place, id/weight untouched.
    const usesRows = await sql`
      SELECT id, type, weight FROM relations WHERE id = ${usesRel}`;
    expect(usesRows.length).toBe(1);
    expect((usesRows[0] as { type: string }).type).toBe("uses");
    expect((usesRows[0] as { weight: number }).weight).toBe(1);

    // Evidence redirected onto the keeper, none lost: both source chunks
    // present, the chunkA collision deduped to one row.
    const evRows = await sql`
      SELECT chunk_id FROM evidence
      WHERE workspace_id = ${workspaceId} AND relation_id = ${keeperRel}
      ORDER BY chunk_id`;
    expect(evRows.length).toBe(2);
    const chunks = (evRows as { chunk_id: string }[]).map((r) => r.chunk_id);
    expect(chunks.sort()).toEqual([chunkA, chunkB].sort());

    // Loser's evidence is gone (redirected or deduped away), not orphaned.
    const loserEv = await sql`
      SELECT 1 FROM evidence WHERE relation_id = ${loserRel}`;
    expect(loserEv.length).toBe(0);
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
      title: "relation-type canon fixture",
      content: "relation-type canon fixture content",
      contentHash: `h-${crypto.randomUUID()}`,
    }),
  );
  if (!isOk(a)) throw a.error;
  const c = await chunkRepo.create(
    ChunkSchema.parse({
      id: chId,
      workspaceId,
      artifactId: artId,
      content: "relation-type canon fixture content",
      index: 0,
    }),
  );
  if (!isOk(c)) throw c.error;
  return chId;
}
