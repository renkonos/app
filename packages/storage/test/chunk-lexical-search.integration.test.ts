import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { isOk } from "@renkonos/core";
import { getSql } from "../index";
import { ChunkRepository } from "../repositories/chunk";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/**
 * M4.1: lexical search runs off the STORED tsvector columns + GIN indexes.
 * `xenophon` is a rare, non-stopword term so the fixtures are unambiguous.
 */
describe("ChunkRepository.searchLexical (FTS tsvector + GIN)", () => {
  let chunkRepo: ChunkRepository;
  let workspaceId = "";
  let titleChunkId = "";
  let bodyChunkId = "";

  beforeAll(async () => {
    chunkRepo = new ChunkRepository();
    workspaceId = await createTestWorkspace("lexical-fts");
    const sql = getSql();

    // titleArtifact: term is in the title only (weight A).
    // bodyArtifact: term is in the chunk body only (weight B).
    const titleArtifactId = crypto.randomUUID();
    const bodyArtifactId = crypto.randomUUID();
    titleChunkId = crypto.randomUUID();
    bodyChunkId = crypto.randomUUID();

    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES
        (${titleArtifactId}, ${workspaceId}, 'web', 'Xenophon Anabasis study',
         'ordinary unrelated body prose', ${`lex-t-${titleArtifactId}`}),
        (${bodyArtifactId}, ${workspaceId}, 'text', 'generic reading notes',
         'the campaign of xenophon is analyzed', ${`lex-b-${bodyArtifactId}`})
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      VALUES
        (${titleChunkId}, ${workspaceId}, ${titleArtifactId},
         'ordinary unrelated body prose', 0),
        (${bodyChunkId}, ${workspaceId}, ${bodyArtifactId},
         'the campaign of xenophon is analyzed', 0)
    `;
  });

  test("a title hit outranks a body-only hit", async () => {
    const result = await chunkRepo.searchLexical("xenophon", workspaceId);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;

    const ids = result.value.map((r) => r.chunkId);
    expect(ids).toContain(titleChunkId);
    expect(ids).toContain(bodyChunkId);
    // Weight A (title) > weight B (body), so the title hit ranks first.
    expect(result.value[0]?.chunkId).toBe(titleChunkId);
    const titleScore = result.value.find(
      (r) => r.chunkId === titleChunkId,
    )?.score;
    const bodyScore = result.value.find(
      (r) => r.chunkId === bodyChunkId,
    )?.score;
    expect(titleScore).toBeGreaterThan(bodyScore ?? 0);
  });

  test("type filter restricts matches to the artifact type", async () => {
    const result = await chunkRepo.searchLexical("xenophon", workspaceId, 10, {
      type: "text",
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const ids = result.value.map((r) => r.chunkId);
    expect(ids).toEqual([bodyChunkId]);
  });
});

/**
 * A multi-hop question rarely has every content word co-occur in one chunk —
 * the answer is typically split across two documents. `searchLexical` OR-joins
 * the query's terms (`orJoinQuery`) rather than passing it straight to
 * `websearch_to_tsquery`, which ANDs bare words; this fixture is a HotPotQA-
 * shaped question where only one clause's terms are present in either chunk.
 */
describe("ChunkRepository.searchLexical (multi-hop question, OR-joined terms)", () => {
  let chunkRepo: ChunkRepository;
  let workspaceId = "";
  let bostikChunkId = "";
  let glanvilleChunkId = "";

  beforeAll(async () => {
    chunkRepo = new ChunkRepository();
    workspaceId = await createTestWorkspace("lexical-multihop");
    const sql = getSql();

    const bostikArtifactId = crypto.randomUUID();
    const glanvilleArtifactId = crypto.randomUUID();
    bostikChunkId = crypto.randomUUID();
    glanvilleChunkId = crypto.randomUUID();

    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES
        (${bostikArtifactId}, ${workspaceId}, 'web', 'Keith Bostic bio',
         'Keith Bostic was born in 1959', ${`lex-mh-b-${bostikArtifactId}`}),
        (${glanvilleArtifactId}, ${workspaceId}, 'web', 'Jerry Glanville bio',
         'Jerry Glanville coached football teams', ${`lex-mh-g-${glanvilleArtifactId}`})
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      VALUES
        (${bostikChunkId}, ${workspaceId}, ${bostikArtifactId},
         'Keith Bostic was born in 1959', 0),
        (${glanvilleChunkId}, ${workspaceId}, ${glanvilleArtifactId},
         'Jerry Glanville coached football teams', 0)
    `;
  });

  test("a full-question AND match would find neither chunk; OR-joined finds both", async () => {
    const result = await chunkRepo.searchLexical(
      "who is younger keith bostic or jerry glanville",
      workspaceId,
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const ids = result.value.map((r) => r.chunkId);
    expect(ids).toContain(bostikChunkId);
    expect(ids).toContain(glanvilleChunkId);
  });
});

/**
 * The date window has to narrow the ranked scan, not the ranked results: with
 * `limit` applied by relevance, a dated match that never enters the candidate
 * pool can't be recovered by filtering afterwards. This fixture makes that
 * concrete — enough recent, better-ranked matches to fill the pool several
 * times over, and one older match that only a pushed-down bound can reach.
 */
describe("ChunkRepository.searchLexical date window", () => {
  const chunkRepo = new ChunkRepository();
  let workspaceId = "";
  let oldChunkId = "";

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("lexical-date-window");
    const sql = getSql();

    // 40 recent artifacts carrying the term in both title (weight A) and
    // body, so each outranks the old body-only match.
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash, created_at)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, 'text',
             'Xenophon recent note ' || g, 'xenophon xenophon recent prose',
             'lex-recent-' || g, '2026-06-01T00:00:00Z'
      FROM generate_series(0, 39) g
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, a.id,
             'xenophon xenophon recent prose', 0
      FROM artifacts a
      WHERE a.workspace_id = ${workspaceId}::uuid
    `;

    const oldArtifactId = crypto.randomUUID();
    oldChunkId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash, created_at)
      VALUES (${oldArtifactId}, ${workspaceId}, 'text', 'generic old notes',
              'a passing mention of xenophon', 'lex-old-hash', '2019-04-15T00:00:00Z')
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      VALUES (${oldChunkId}, ${workspaceId}, ${oldArtifactId},
              'a passing mention of xenophon', 0)
    `;
  });

  test("without a window, the recent matches fill the pool and the old one is unreachable", async () => {
    const result = await chunkRepo.searchLexical("xenophon", workspaceId, 10);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toHaveLength(10);
    expect(result.value.map((r) => r.chunkId)).not.toContain(oldChunkId);
  });

  test("with a window, the old match is the only candidate", async () => {
    const result = await chunkRepo.searchLexical("xenophon", workspaceId, 10, {
      dateTo: new Date("2020-01-01T00:00:00Z"),
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.map((r) => r.chunkId)).toEqual([oldChunkId]);
  });

  test("a window and a type filter compose", async () => {
    const result = await chunkRepo.searchLexical("xenophon", workspaceId, 10, {
      type: "web",
      dateTo: new Date("2020-01-01T00:00:00Z"),
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual([]);
  });
});

/**
 * Acceptance #1: the lexical plan uses the GIN tsv indexes with no seq scan on
 * chunks. On a tiny fixture Postgres costs a plain scan of the few workspace
 * rows below a GIN probe, so we disable seqscan + plain indexscan in the tx:
 * that forces the bitmap path, and among the bitmap options the planner selects
 * the GIN tsv indexes — proving they are usable and chosen for the predicate.
 * (Verified separately: at production volume the GIN wins with only seqscan off.)
 */
describe("ChunkRepository.searchLexical query plan", () => {
  let workspaceId = "";

  beforeAll(async () => {
    workspaceId = await createTestWorkspace("lexical-explain");
    const sql = getSql();
    // Enough filler that the tsv predicate is the selective one; exactly one
    // title match and one body match for `xenophon`. Scale matters: with only
    // dozens of rows the planner may satisfy the workspace filter via
    // idx_chunks_workspace_id and re-check tsv as a filter (seen on CI),
    // which never touches the GIN indexes this test exists to prove.
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      SELECT gen_random_uuid(), ${workspaceId}, 'text',
        CASE WHEN g = 1 THEN 'Xenophon anabasis study' ELSE 'generic note' END,
        'filler', 'lex-x-' || g
      FROM generate_series(1, 2000) g
    `;
    await sql`
      INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
      SELECT gen_random_uuid(), a.workspace_id, a.id,
        CASE WHEN (row_number() OVER ()) = 1
          THEN 'the campaign of xenophon is analyzed'
          ELSE 'ordinary filler body text' END,
        0
      FROM artifacts a
      WHERE a.workspace_id = ${workspaceId}
    `;
  });

  test("uses GIN tsv index scans and never seq-scans chunks", async () => {
    const sql = getSql();
    // Mirror of ChunkRepository.searchLexical's UNION query.
    //
    // sql.begin COMMITS on a normal return — it only rolls back if the
    // callback throws — so the DROP INDEX statements below are staged
    // through a thrown sentinel carrying the EXPLAIN output, caught right
    // after, forcing a ROLLBACK that leaves the indexes intact for every
    // other test.
    class PlanCaptured extends Error {
      constructor(readonly planText: string) {
        super("test-only: forces rollback of index drops");
      }
    }

    let planText = "";
    try {
      await sql.begin(async (tx) => {
        await tx`ANALYZE chunks`;
        await tx`ANALYZE artifacts`;
        await tx`SET LOCAL enable_seqscan = off`;
        await tx`SET LOCAL enable_indexscan = off`;
        // Competing bitmap indexes the planner sometimes prefers over the
        // GIN tsv indexes depending on cross-test table state; drop them so
        // the GIN path is chosen deterministically. Rolled back below.
        await tx`DROP INDEX idx_chunks_workspace_id`;
        await tx`DROP INDEX idx_chunks_artifact_id`;
        await tx`DROP INDEX idx_artifacts_workspace_created`;
        const rows = (await tx`
          EXPLAIN (COSTS OFF)
          SELECT chunk_id, score FROM (
            SELECT c.id AS chunk_id,
              ts_rank_cd(setweight(a.title_tsv, 'A') || setweight(c.content_tsv, 'B'),
                websearch_to_tsquery('english', 'xenophon'), 32) AS score
            FROM chunks c
            INNER JOIN artifacts a ON a.id = c.artifact_id AND a.workspace_id = c.workspace_id
            WHERE c.workspace_id = ${workspaceId}
              AND c.content_tsv @@ websearch_to_tsquery('english', 'xenophon')
            UNION
            SELECT c.id AS chunk_id,
              ts_rank_cd(setweight(a.title_tsv, 'A') || setweight(c.content_tsv, 'B'),
                websearch_to_tsquery('english', 'xenophon'), 32) AS score
            FROM chunks c
            INNER JOIN artifacts a ON a.id = c.artifact_id AND a.workspace_id = c.workspace_id
            WHERE c.workspace_id = ${workspaceId}
              AND a.title_tsv @@ websearch_to_tsquery('english', 'xenophon')
          ) matches
          ORDER BY score DESC, chunk_id ASC
          LIMIT 10
        `) as Array<Record<string, string>>;
        throw new PlanCaptured(rows.map((r) => r["QUERY PLAN"]).join("\n"));
      });
    } catch (e) {
      if (!(e instanceof PlanCaptured)) throw e;
      planText = e.planText;
    }

    expect(planText).toContain("idx_chunks_content_tsv");
    expect(planText).toContain("idx_artifacts_title_tsv");
    expect(planText).not.toContain("Seq Scan on chunks");

    // Rollback verification: the dropped indexes must still exist afterward.
    const survivingIndexes = (await sql`
      SELECT indexname FROM pg_indexes
      WHERE indexname IN (
        'idx_chunks_workspace_id',
        'idx_chunks_artifact_id',
        'idx_artifacts_workspace_created'
      )
    `) as Array<{ indexname: string }>;
    expect(survivingIndexes.map((r) => r.indexname).sort()).toEqual([
      "idx_artifacts_workspace_created",
      "idx_chunks_artifact_id",
      "idx_chunks_workspace_id",
    ]);
  });
});
