import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EMBEDDING_DIMENSION, isOk } from "@renkonos/core";
import { getSql } from "../index";
import { hnswEfSearch } from "../repo-kit";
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

  test("hnswEfSearch computes LEAST(400, limit * 2), guarded to a positive integer", () => {
    expect(hnswEfSearch(50)).toBe(100);
    expect(hnswEfSearch(200)).toBe(400);
    expect(hnswEfSearch(300)).toBe(400); // cap
    expect(hnswEfSearch(1)).toBe(2);
    expect(hnswEfSearch(0)).toBe(2); // floor: never SET LOCAL ... = 0
    expect(hnswEfSearch(-7)).toBe(2);
    expect(hnswEfSearch(2.7)).toBe(4); // truncated, never fractional
    expect(hnswEfSearch(Number.NaN)).toBe(2);
  });

  test("vector leg returns the full candidateLimit with 200 embedded chunks", async () => {
    // Pre-fix premise was ef_search=40 capping recall at <= 40 rows; on
    // pgvector 0.8.2 a 200-row index scan doesn't truncate, so this asserts
    // full recall holds with the SET LOCAL guard in place.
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
    expect(tx?.[0]).toBe("SET LOCAL hnsw.ef_search = 100");
  });

  test("entity vector search issues capped SET LOCAL hnsw.ef_search in the same tx", async () => {
    const transactions = await captureTxStatements(() =>
      entityRepo.searchSimilar(randomVector(), workspaceId, { limit: 300 }),
    );
    const tx = transactions.find((stmts) =>
      stmts.some((s) => s.includes("entities")),
    );
    expect(tx).toBeDefined();
    expect(tx?.[0]).toBe("SET LOCAL hnsw.ef_search = 400");
  });
});
