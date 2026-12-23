import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EMBEDDING_DIMENSION, isOk } from "@renkonos/core";
import { getSql } from "../index";
import { EmbeddingRepository } from "../repositories/embedding";
import { EntityRepository } from "../repositories/entity";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

let embeddingRepo: EmbeddingRepository;
let entityRepo: EntityRepository;

const randomVector = (): number[] =>
  Array.from({ length: EMBEDDING_DIMENSION }, () => Math.random());

const toVectorLiteral = (v: number[]): string => `[${v.join(",")}]`;

/**
 * Captures the SQL statement text drizzle issues per transaction by wrapping
 * the shared Bun.sql client's `begin` and the per-tx client's `unsafe`
 * (every statement — raw execute and query-builder alike — goes through
 * `unsafe`). Returns one string[] per transaction opened during `run`.
 * BEGIN/COMMIT are handled by Bun below the callback, so they aren't captured.
 */
async function captureTxStatements<T>(
  run: () => PromiseLike<T>,
): Promise<string[][]> {
  // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
  const client = getSql() as any;
  const origBegin = client.begin.bind(client);
  const transactions: string[][] = [];
  // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
  client.begin = (fn: (tx: any) => Promise<unknown>) =>
    // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
    origBegin(async (txClient: any) => {
      const statements: string[] = [];
      transactions.push(statements);
      const origUnsafe = txClient.unsafe.bind(txClient);
      // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
      txClient.unsafe = (...args: any[]) => {
        statements.push(String(args[0]));
        return origUnsafe(...args);
      };
      return fn(txClient);
    });
  try {
    await run();
  } finally {
    client.begin = origBegin;
  }
  return transactions;
}

describe("hnsw ef_search tuning", () => {
  let workspaceId = "";
  const artifactId = crypto.randomUUID();

  beforeAll(async () => {
    await setupTestDatabase();
    embeddingRepo = new EmbeddingRepository();
    entityRepo = new EntityRepository();
    workspaceId = await createTestWorkspace("hnsw-ef-search-test");
    const sql = getSql();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES (${artifactId}, ${workspaceId}, 'text', 'hnsw fixture', 'body', 'hnsw-ef-hash')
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
      vec: toVectorLiteral(randomVector()),
    }));
    await sql`
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      SELECT gen_random_uuid(), ${workspaceId}::uuid, (e->>'chunkId')::uuid, (e->>'vec')::vector, 'test-model'
      FROM jsonb_array_elements(${JSON.stringify(payload)}::jsonb) e
    `;
  });

  afterAll(teardownTestDatabase);

  test("vector leg returns the full candidateLimit with 200 embedded chunks", async () => {
    const result = await embeddingRepo.searchSimilar(
      randomVector(),
      workspaceId,
      "test-model",
      50,
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toHaveLength(50);
      const distances = result.value.map((r) => r.distance);
      expect([...distances].sort((a, b) => a - b)).toEqual(distances);
    }
  });

  test("chunk vector search issues SET LOCAL hnsw.ef_search in the same tx", async () => {
    const transactions = await captureTxStatements(() =>
      embeddingRepo.searchSimilar(
        randomVector(),
        workspaceId,
        "test-model",
        50,
      ),
    );
    const tx = transactions.find((stmts) =>
      stmts.some((s) => s.includes('"embeddings"')),
    );
    expect(tx).toBeDefined();
    expect(tx?.[0]).toBe("SET LOCAL hnsw.ef_search = 1000");
  });

  test("entity vector search issues SET LOCAL hnsw.ef_search in the same tx", async () => {
    const transactions = await captureTxStatements(() =>
      entityRepo.searchSimilar(randomVector(), workspaceId, { limit: 300 }),
    );
    const tx = transactions.find((stmts) =>
      stmts.some((s) => s.includes("entities")),
    );
    expect(tx).toBeDefined();
    expect(tx?.[0]).toBe("SET LOCAL hnsw.ef_search = 1000");
  });
});

/**
 * Runs `run` with the plan and the scan mode that hide rows at scale: the
 * planner must walk the HNSW index, and iterative scans start switched off,
 * which is the default before pgvector 1.0. A setting that the repository
 * issues later in the same transaction still wins.
 */
async function withFilteredIndexScan<T>(run: () => PromiseLike<T>): Promise<T> {
  // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
  const client = getSql() as any;
  const origBegin = client.begin.bind(client);
  // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
  client.begin = (fn: (tx: any) => Promise<unknown>) =>
    // biome-ignore lint/suspicious/noExplicitAny: driver-internal wrapping.
    origBegin(async (tx: any) => {
      await tx`SET LOCAL enable_sort = off`;
      await tx`SELECT set_config('hnsw.iterative_scan', 'off', true)
        FROM pg_extension
        WHERE extname = 'vector'
          AND string_to_array(extversion, '.')::int[] >= ARRAY[0, 8]`;
      return fn(tx);
    });
  try {
    return await run();
  } finally {
    client.begin = origBegin;
  }
}

describe("a workspace that shares the HNSW index with closer vectors", () => {
  // A random direction per run keeps this query away from the rows of others.
  const query = Array.from(
    { length: EMBEDDING_DIMENSION },
    () => Math.random() * 2 - 1,
  );
  /** A vector whose distance from `query` grows with `spread`. */
  const vectorAround = (spread: number): string =>
    toVectorLiteral(query.map((x) => x + (Math.random() - 0.5) * spread));
  let workspaceId = "";
  let otherWorkspaceId = "";

  beforeAll(async () => {
    await setupTestDatabase();
    // Rows that earlier runs deleted stay in the index until vacuum, and enough
    // of them hide the rows of this test.
    await getSql()`VACUUM embeddings`;
    await getSql()`VACUUM entities`;
    embeddingRepo = new EmbeddingRepository();
    entityRepo = new EntityRepository();
    workspaceId = await createTestWorkspace("hnsw-filtered");
    otherWorkspaceId = await createTestWorkspace("hnsw-closer");
  });

  afterAll(teardownTestDatabase);

  const seedChunks = async (owner: string, count: number, spread: number) => {
    const sql = getSql();
    const artifactId = crypto.randomUUID();
    await sql`
      INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
      VALUES (${artifactId}, ${owner}, 'text', 'fixture', 'body', ${artifactId})
    `;
    const rows = Array.from({ length: count }, (_, index) => ({
      id: crypto.randomUUID(),
      index,
      vec: vectorAround(spread),
    }));
    await sql`
      WITH rows AS (
        SELECT (e->>'id')::uuid AS id, (e->>'index')::int AS index, (e->>'vec')::vector AS vec
        FROM jsonb_array_elements(${JSON.stringify(rows)}::jsonb) e
      ), inserted AS (
        INSERT INTO chunks (id, workspace_id, artifact_id, content, index)
        SELECT id, ${owner}::uuid, ${artifactId}::uuid, 'chunk ' || index, index FROM rows
      )
      INSERT INTO embeddings (id, workspace_id, chunk_id, vector, model)
      SELECT gen_random_uuid(), ${owner}::uuid, id, vec, 'test-model' FROM rows
    `;
  };

  test("chunk search still fills the limit", async () => {
    // More closer rows than ef_search can hold, so only a scan that goes on
    // past the first batch reaches this workspace.
    await seedChunks(workspaceId, 60, 0.7);
    await seedChunks(otherWorkspaceId, 1_200, 0.5);

    const result = await withFilteredIndexScan(() =>
      embeddingRepo.searchSimilar(query, workspaceId, "test-model", 50),
    );
    expect(isOk(result) && result.value.length).toBe(50);
  }, 30_000);

  test("entity search finds its neighbours", async () => {
    const seed = (owner: string, count: number, spread: number) => {
      const rows = Array.from({ length: count }, (_, i) => ({
        name: `entity ${i}`,
        vec: vectorAround(spread),
      }));
      return getSql()`
        INSERT INTO entities (id, workspace_id, name, type, embedding)
        SELECT gen_random_uuid(), ${owner}::uuid, e->>'name', 'Concept', (e->>'vec')::vector
        FROM jsonb_array_elements(${JSON.stringify(rows)}::jsonb) e
      `;
    };
    await seed(workspaceId, 20, 0.7);
    await seed(otherWorkspaceId, 300, 0.5);

    const result = await withFilteredIndexScan(() =>
      entityRepo.searchSimilar(query, workspaceId, { limit: 10 }),
    );
    expect(isOk(result) && result.value.length).toBe(10);
  }, 30_000);
});
