import { describe, expect, test } from "bun:test";
import { errAsync, isOk, okAsync, ResultAsync } from "@onrails/result";
import type { Chunk } from "@renkonos/core";
import {
  DEFAULT_EXTRACTION_CONCURRENCY,
  runExtractionPool,
} from "./extraction-fanout";

/**
 * `runExtractionPool` is the one chunk fan-out for graph extraction: filter
 * already-extracted chunks, pool the per-chunk `extract` calls, then fire
 * the detached derived-data sweeps once any chunk landed. These tests pin
 * the pool mechanics directly against a fake `extract` callback — no
 * `ExtractionService`, no DB — so the detached sweeps (which reach for a
 * real DB connection via `getDb()`) must never surface here.
 * `sweepCoOccurrencesDetached` / `decayRelationWeightsDetached` wrap their
 * synchronous `getDb()` throw in try/catch precisely so these tests pass
 * with no storage initialized, regardless of what other spec files ran
 * (and initialized storage) earlier in the same `bun test` process — the
 * previous incarnation of this coverage (in optional-graph.spec.ts) could
 * flake depending on test-file run order before that guard existed.
 */

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";

const makeChunks = (n: number, overrides: Partial<Chunk> = {}): Chunk[] =>
  Array.from(
    { length: n },
    (_, i): Chunk => ({
      id: `chunk-${i}`,
      workspaceId: TEST_WORKSPACE_ID,
      artifactId: "artifact-id",
      content: `chunk ${i} content`,
      index: i,
      metadata: {},
      embeddingStatus: "embedded",
      embeddingError: null,
      embeddingAttempts: 0,
      extractionStatus: "pending",
      extractionError: null,
      extractionAttempts: 0,
      embeddingStartedAt: null,
      embeddingFinishedAt: null,
      extractionStartedAt: null,
      extractionFinishedAt: null,
      embeddingDurationMs: null,
      extractionDurationMs: null,
      embeddingProvider: null,
      embeddingModel: null,
      extractionProvider: null,
      extractionModel: null,
      ...overrides,
    }),
  );

type FakeExtractResult = { ok: true } | { ok: false; err: string };
type FakeExtractImpl = (chunk: Chunk) => Promise<FakeExtractResult>;

function makeFakeExtract(impl?: FakeExtractImpl) {
  const calls: Chunk[] = [];
  let inFlight = 0;
  let peak = 0;
  const defaultImpl: FakeExtractImpl = async () => ({ ok: true as const });
  const run = impl ?? defaultImpl;

  const extract = (chunk: Chunk): ResultAsync<void, Error> => {
    calls.push(chunk);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    return ResultAsync.fromSafePromise(
      run(chunk).then((r) => {
        inFlight -= 1;
        return r;
      }),
    ).andThen((r) => (r.ok ? okAsync(undefined) : errAsync(new Error(r.err))));
  };

  return { extract, calls, getPeak: () => peak };
}

describe("runExtractionPool", () => {
  test("processes all pending chunks", async () => {
    const { extract, calls } = makeFakeExtract();
    const chunks = makeChunks(5);
    const result = await runExtractionPool(chunks, TEST_WORKSPACE_ID, extract, {
      concurrency: 2,
    });
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.processed).toBe(5);
      expect(result.value.failures).toHaveLength(0);
    }
    expect(calls.map((c) => c.id).sort()).toEqual(
      chunks.map((c) => c.id).sort(),
    );
  });

  test("skips chunks already at extraction_status='extracted' or 'needs_review'", async () => {
    const { extract, calls } = makeFakeExtract();
    const chunks = [
      ...makeChunks(2, { extractionStatus: "extracted" }).map((c, i) => ({
        ...c,
        id: `done-${i}`,
      })),
      ...makeChunks(1, { extractionStatus: "needs_review" }).map((c) => ({
        ...c,
        id: "review-0",
      })),
      ...makeChunks(3),
    ];
    const result = await runExtractionPool(chunks, TEST_WORKSPACE_ID, extract, {
      concurrency: 4,
    });
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.processed).toBe(3);
    expect(calls.map((c) => c.id)).not.toContain("done-0");
    expect(calls.map((c) => c.id)).not.toContain("done-1");
    expect(calls.map((c) => c.id)).not.toContain("review-0");
  });

  test("respects concurrency cap (peak in-flight <= N)", async () => {
    const { extract, getPeak } = makeFakeExtract(
      () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 20)),
    );
    const result = await runExtractionPool(
      makeChunks(12),
      TEST_WORKSPACE_ID,
      extract,
      { concurrency: 3 },
    );
    expect(isOk(result)).toBe(true);
    expect(getPeak()).toBeLessThanOrEqual(3);
    expect(getPeak()).toBeGreaterThan(1);
  });

  test("concurrency=1 forces sequential (peak in-flight = 1)", async () => {
    const { extract, getPeak } = makeFakeExtract(
      () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 5)),
    );
    const result = await runExtractionPool(
      makeChunks(4),
      TEST_WORKSPACE_ID,
      extract,
      { concurrency: 1 },
    );
    expect(isOk(result)).toBe(true);
    expect(getPeak()).toBe(1);
  });

  test("default concurrency is > 1 (regression guard against sequential default)", async () => {
    // No `concurrency` option set — must hit the pool's parallel default.
    const { extract, getPeak } = makeFakeExtract(
      () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 20)),
    );
    const result = await runExtractionPool(
      makeChunks(8),
      TEST_WORKSPACE_ID,
      extract,
    );
    expect(isOk(result)).toBe(true);
    expect(getPeak()).toBeGreaterThan(1);
    expect(DEFAULT_EXTRACTION_CONCURRENCY).toBeGreaterThan(1);
  });

  test("partial failure: aggregates into `run.failures`, doesn't fail-fast", async () => {
    let count = 0;
    const { extract, calls } = makeFakeExtract(async () => {
      const i = count++;
      return i === 1 ? { ok: false, err: "boom" } : { ok: true };
    });
    const result = await runExtractionPool(
      makeChunks(4),
      TEST_WORKSPACE_ID,
      extract,
      { concurrency: 1 },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.processed).toBe(4);
      expect(result.value.failures).toHaveLength(1);
      expect(result.value.failures[0]?.error.message).toBe("boom");
    }
    // Pool didn't stop at the failure — all 4 chunks were dispatched.
    expect(calls).toHaveLength(4);
  });

  test("abort signal stops new dispatches; remaining queue reported as aborted", async () => {
    const controller = new AbortController();
    const { extract, calls } = makeFakeExtract(
      () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 30)),
    );
    const promise = runExtractionPool(
      makeChunks(10),
      TEST_WORKSPACE_ID,
      extract,
      { concurrency: 2, signal: controller.signal },
    );
    // Fire abort after first dispatch round so workers exit at next
    // top-of-loop check, leaving queue items unprocessed.
    setTimeout(() => controller.abort(), 5);
    const result = await promise;
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.aborted).toBeGreaterThan(0);
    }
    // At least some chunks must have been left in the queue.
    expect(calls.length).toBeLessThan(10);
  });
});
