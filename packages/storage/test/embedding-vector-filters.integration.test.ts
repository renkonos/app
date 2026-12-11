import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EMBEDDING_DIMENSION, isOk } from "@renkonos/core";
import { getSql } from "../index";
import { EmbeddingRepository } from "../repositories/embedding";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

// Cosine distance only sees direction, not magnitude — two uniformly-filled
// vectors point the same way regardless of scale, so "near"/"far" fixtures
// need genuinely different directions. These two are orthogonal (disjoint
// nonzero coordinates), giving an exact, deterministic distance: 0 for the
// query against its own direction, 1 against the orthogonal one.
const directionA = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
  i % 2 === 0 ? 1 : 0,
);
const directionB = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
  i % 2 === 0 ? 0 : 1,
);
const queryVector = directionA;
const nearVector = directionA;
const farVector = directionB;
const toVectorLiteral = (v: number[]): string => `[${v.join(",")}]`;

/**
 * M5.3: the vector leg pushes `artifact.type` and `embeddings.model` into
 * SQL (previously a JS post-filter starved the candidate pool, and stale
 * or duplicate embedding rows could occupy multiple result ranks).
 */
describe("EmbeddingRepository.searchSimilar SQL filters", () => {
  const embeddingRepo = new EmbeddingRepository();

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  test("type filter returns the full candidateLimit of the matching type, not starved by closer non-matching hits", async () => {
    const workspaceId = await createTestWorkspace("vector-type-filter");
    const sql = getSql();

    const textArtifactId = crypto.randomUUID();
    const webArtifactId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES
        (${textArtifactId}, ${workspaceId}, 'text', 'text fixture', 'body', 'vtf-text-hash'),
        (${webArtifactId}, ${workspaceId}, 'web', 'web fixture', 'body', 'vtf-web-hash')
    `;

    // 50 'text' chunks with a vector near the query — these dominate the top
    // of any unfiltered ANN ranking. 10 'web' chunks are farther away; a
    // post-hydration JS filter on a candidateLimit=10 unfiltered scan would
    // see zero of them. The SQL type filter restricts the ANN scan itself,
    // so all 10 'web' chunks come back regardless of the 'text' chunks.
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, ${textArtifactId}::uuid, 'text chunk ' || g, g
      FROM generate_series(0, 49) g
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, ${webArtifactId}::uuid, 'web chunk ' || g, g
      FROM generate_series(0, 9) g
    `;

    const textChunkRows = (await sql`
      SELECT id FROM chunks WHERE artifact_id = ${textArtifactId}
    `) as { id: string }[];
    const webChunkRows = (await sql`
      SELECT id FROM chunks WHERE artifact_id = ${webArtifactId}
    `) as { id: string }[];
    const textChunkIds = textChunkRows.map((r) => r.id);
    const webChunkIds = webChunkRows.map((r) => r.id);

    const embeddingPayload = [
      ...textChunkIds.map((chunkId: string) => ({
        chunkId,
        vec: toVectorLiteral(nearVector),
      })),
      ...webChunkIds.map((chunkId: string) => ({
        chunkId,
        vec: toVectorLiteral(farVector),
      })),
    ];
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, (e->>'chunkId')::uuid, (e->>'vec')::vector, 'test-model'
      FROM jsonb_array_elements(${JSON.stringify(embeddingPayload)}::jsonb) e
    `;

    const result = await embeddingRepo.searchSimilar(
      queryVector,
      workspaceId,
      "test-model",
      10,
      { type: "web" },
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(10);
    const webChunkIdSet = new Set(webChunkIds);
    for (const match of result.value) {
      expect(webChunkIdSet.has(match.chunkId)).toBe(true);
    }
  });

  test("a chunk with old + new model embeddings appears once, using the current-model distance", async () => {
    const workspaceId = await createTestWorkspace("vector-model-filter");
    const sql = getSql();
    const artifactId = crypto.randomUUID();
    const chunkId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES (${artifactId}, ${workspaceId}, 'text', 'reembed fixture', 'body', 'vmf-hash')
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      VALUES (${chunkId}, ${workspaceId}, ${artifactId}, 'chunk', 0)
    `;
    // Stale embedding from the old model is far from the query; the current
    // model's embedding is near. Only the current-model row should surface.
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      VALUES
        (gen_random_uuid(), ${workspaceId}::uuid, ${chunkId}::uuid, ${toVectorLiteral(farVector)}::vector, 'old-model'),
        (gen_random_uuid(), ${workspaceId}::uuid, ${chunkId}::uuid, ${toVectorLiteral(nearVector)}::vector, 'new-model')
    `;

    const result = await embeddingRepo.searchSimilar(
      queryVector,
      workspaceId,
      "new-model",
      5,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.chunkId).toBe(chunkId);
    // nearVector shares the query's direction (distance 0); farVector is
    // orthogonal (distance 1) — proves the current-model row won, not an
    // arbitrary one.
    expect(result.value[0]?.distance).toBeCloseTo(0, 5);
  });

  test("a chunk with two same-model embeddings (mid-re-embed race) appears once, using the nearest distance", async () => {
    const workspaceId = await createTestWorkspace("vector-distinct-on");
    const sql = getSql();
    const artifactId = crypto.randomUUID();
    const chunkId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES (${artifactId}, ${workspaceId}, 'text', 'dup fixture', 'body', 'vdo-hash')
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      VALUES (${chunkId}, ${workspaceId}, ${artifactId}, 'chunk', 0)
    `;
    // Two rows, same model, same chunk — the DISTINCT ON case: model
    // equality alone can't dedupe this, only the DISTINCT ON (chunk_id).
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      VALUES
        (gen_random_uuid(), ${workspaceId}::uuid, ${chunkId}::uuid, ${toVectorLiteral(farVector)}::vector, 'test-model'),
        (gen_random_uuid(), ${workspaceId}::uuid, ${chunkId}::uuid, ${toVectorLiteral(nearVector)}::vector, 'test-model')
    `;

    const result = await embeddingRepo.searchSimilar(
      queryVector,
      workspaceId,
      "test-model",
      5,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.chunkId).toBe(chunkId);
    expect(result.value[0]?.distance).toBeCloseTo(0, 5);
  });

  test("date window restricts the ANN scan, so an old match isn't starved by nearer recent chunks", async () => {
    const workspaceId = await createTestWorkspace("vector-date-filter");
    const sql = getSql();

    const recentArtifactId = crypto.randomUUID();
    const oldArtifactId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash, created_at)
      VALUES
        (${recentArtifactId}, ${workspaceId}, 'text', 'recent fixture', 'body', 'vdf-recent-hash', '2026-06-01T00:00:00Z'),
        (${oldArtifactId}, ${workspaceId}, 'text', 'old fixture', 'body', 'vdf-old-hash', '2019-04-15T00:00:00Z')
    `;

    // Same shape as the type-filter case above, with the window as the
    // discriminator: 50 recent chunks sit near the query and would fill any
    // unfiltered candidateLimit=10 scan, while the 10 chunks actually inside
    // the requested window are farther away. A post-hydration date filter
    // sees none of them and returns nothing at all.
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, ${recentArtifactId}::uuid, 'recent chunk ' || g, g
      FROM generate_series(0, 49) g
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, ${oldArtifactId}::uuid, 'old chunk ' || g, g
      FROM generate_series(0, 9) g
    `;

    const oldChunkRows = (await sql`
      SELECT id FROM chunks WHERE artifact_id = ${oldArtifactId}
    `) as { id: string }[];
    const recentChunkRows = (await sql`
      SELECT id FROM chunks WHERE artifact_id = ${recentArtifactId}
    `) as { id: string }[];
    const oldChunkIds = oldChunkRows.map((r) => r.id);

    const embeddingPayload = [
      ...recentChunkRows.map(({ id }) => ({
        chunkId: id,
        vec: toVectorLiteral(nearVector),
      })),
      ...oldChunkIds.map((chunkId) => ({
        chunkId,
        vec: toVectorLiteral(farVector),
      })),
    ];
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, (e->>'chunkId')::uuid, (e->>'vec')::vector, 'test-model'
      FROM jsonb_array_elements(${JSON.stringify(embeddingPayload)}::jsonb) e
    `;

    const result = await embeddingRepo.searchSimilar(
      queryVector,
      workspaceId,
      "test-model",
      10,
      { dateTo: new Date("2020-01-01T00:00:00Z") },
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(10);
    const oldChunkIdSet = new Set(oldChunkIds);
    for (const match of result.value) {
      expect(oldChunkIdSet.has(match.chunkId)).toBe(true);
    }
  });

  test("date bounds are inclusive on both ends", async () => {
    const workspaceId = await createTestWorkspace("vector-date-bounds");
    const sql = getSql();
    const artifactId = crypto.randomUUID();
    const boundary = "2026-05-10T12:00:00Z";
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash, created_at)
      VALUES (${artifactId}, ${workspaceId}, 'text', 'boundary fixture', 'body', 'vdb-hash', ${boundary})
    `;
    const chunkId = crypto.randomUUID();
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      VALUES (${chunkId}, ${workspaceId}, ${artifactId}, 'chunk', 0)
    `;
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      VALUES (gen_random_uuid(), ${workspaceId}::uuid, ${chunkId}::uuid, ${toVectorLiteral(nearVector)}::vector, 'test-model')
    `;

    // An artifact created exactly on a bound is in, matching the
    // post-hydration filter this replaced (`<` / `>`, not `<=` / `>=`).
    const onBound = await embeddingRepo.searchSimilar(
      queryVector,
      workspaceId,
      "test-model",
      5,
      { dateFrom: new Date(boundary), dateTo: new Date(boundary) },
    );
    expect(isOk(onBound)).toBe(true);
    if (!isOk(onBound)) return;
    expect(onBound.value).toHaveLength(1);

    const justOutside = await embeddingRepo.searchSimilar(
      queryVector,
      workspaceId,
      "test-model",
      5,
      { dateFrom: new Date("2026-05-10T12:00:00.001Z") },
    );
    expect(isOk(justOutside)).toBe(true);
    if (!isOk(justOutside)) return;
    expect(justOutside.value).toHaveLength(0);
  });

  test("vector leg's ANN scan still uses the HNSW index with the type join in place", async () => {
    const workspaceId = await createTestWorkspace("vector-hnsw-plan");
    const sql = getSql();
    const artifactId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES (${artifactId}, ${workspaceId}, 'text', 'plan fixture', 'body', 'vhp-hash')
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, ${artifactId}::uuid, 'chunk ' || g, g
      FROM generate_series(0, 199) g
    `;
    const chunkRows = (await sql`
      SELECT id FROM chunks WHERE workspace_id = ${workspaceId}
    `) as { id: string }[];
    const payload = chunkRows.map((r) => ({
      chunkId: r.id,
      vec: toVectorLiteral(nearVector),
    }));
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, (e->>'chunkId')::uuid, (e->>'vec')::vector, 'test-model'
      FROM jsonb_array_elements(${JSON.stringify(payload)}::jsonb) e
    `;

    // Same join+filter shape the repository issues for a type-scoped search.
    // At this fixture's tiny scale (200 rows, one artifact) the planner's
    // cost model prefers a full nested-loop-and-sort over the HNSW index —
    // the same tiny-scale distortion `chunk-lexical-search.integration.test.ts`
    // documents for the GIN index. `enable_seqscan`/`enable_sort` off forces
    // the deterministic, at-scale-realistic plan for this assertion only.
    const planRows = await sql.begin(async (tx) => {
      await tx`SET LOCAL hnsw.ef_search = 100`;
      await tx`SET LOCAL enable_seqscan = off`;
      await tx`SET LOCAL enable_sort = off`;
      return tx`
        EXPLAIN (COSTS OFF)
        WITH candidates AS (
          SELECT e.chunk_id AS chunk_id,
            e.vector <=> ${toVectorLiteral(queryVector)}::vector AS distance
          FROM embeddings e
          INNER JOIN chunks c ON c.id = e.chunk_id AND c.workspace_id = e.workspace_id
          INNER JOIN artifacts a ON a.id = c.artifact_id AND a.workspace_id = c.workspace_id
          WHERE e.workspace_id = ${workspaceId}
            AND e.model = 'test-model'
            AND a.type = 'text'
          ORDER BY distance ASC
          LIMIT 50
        ),
        deduped AS (
          SELECT DISTINCT ON (chunk_id) chunk_id, distance
          FROM candidates
          ORDER BY chunk_id, distance ASC
        )
        SELECT chunk_id, distance FROM deduped
        ORDER BY distance ASC
        LIMIT 50
      `;
    });
    const planText = (planRows as Array<Record<string, string>>)
      .map((r) => r["QUERY PLAN"])
      .join("\n");

    expect(planText).toContain("idx_embeddings_vector_hnsw");
  });
});
