import { describe, expect, test } from "bun:test";
import { fromNullable } from "@onrails/maybe";
import { isOk, okAsync, type ResultAsync } from "@onrails/result";
import type { Chunk, PartialPoolRun } from "@renkonos/core";
import type { ExtractChunksOptions, ExtractionService } from "@renkonos/graph";
import type { ChunkRepository } from "@renkonos/storage";
import { maybeExtractGraphWarnings } from "./optional-graph";

/**
 * `maybeExtractGraphWarnings` is pure ingest-side *policy* over
 * `ExtractionService.extractChunks` (which now owns the pool fan-out —
 * see packages/graph/extraction-fanout.spec.ts for that coverage): map a
 * `PartialPoolRun` onto ingestion warnings, or skip entirely when
 * extraction isn't requested / no service is configured. These tests
 * drive it against a fake `ExtractionService` that returns canned
 * `PartialPoolRun` values — no pool, no DB.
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

const emptyRun: PartialPoolRun<Chunk> = {
  processed: 0,
  aborted: 0,
  failures: [],
};

type ExtractChunksCall = {
  chunks: Chunk[];
  workspaceId: string;
  options: ExtractChunksOptions;
};

function makeFakeService(run: PartialPoolRun<Chunk> = emptyRun) {
  const calls: ExtractChunksCall[] = [];
  const chunkRepo = {} as unknown as ChunkRepository;
  const service = {
    extractChunks: (
      chunks: Chunk[],
      workspaceId: string,
      options: ExtractChunksOptions,
    ): ResultAsync<PartialPoolRun<Chunk>, Error> => {
      calls.push({ chunks, workspaceId, options });
      return okAsync(run);
    },
  } as unknown as ExtractionService;
  return { service, chunkRepo, calls };
}

describe("maybeExtractGraphWarnings", () => {
  test("noop when extractGraph: false", async () => {
    const { service, chunkRepo, calls } = makeFakeService();
    const result = await maybeExtractGraphWarnings(
      fromNullable(service),
      chunkRepo,
      TEST_WORKSPACE_ID,
      makeChunks(3),
      { extractGraph: false },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual([]);
    expect(calls.length).toBe(0);
  });

  test("noop when extraction service is None", async () => {
    const { chunkRepo } = makeFakeService();
    const result = await maybeExtractGraphWarnings(
      fromNullable<ExtractionService>(null),
      chunkRepo,
      TEST_WORKSPACE_ID,
      makeChunks(3),
      { extractGraph: true },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual([]);
  });

  test("no warnings when the run has no failures and nothing aborted", async () => {
    const { service, chunkRepo } = makeFakeService({
      processed: 5,
      aborted: 0,
      failures: [],
    });
    const result = await maybeExtractGraphWarnings(
      fromNullable(service),
      chunkRepo,
      TEST_WORKSPACE_ID,
      makeChunks(5),
      { extractGraph: true },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual([]);
  });

  test("partial failure: maps to `extraction_partial` warning with failed/total counts + first error message", async () => {
    const chunks = makeChunks(4);
    const { service, chunkRepo } = makeFakeService({
      processed: 4,
      aborted: 0,
      failures: [{ item: chunks[1] as Chunk, error: new Error("boom") }],
    });
    const result = await maybeExtractGraphWarnings(
      fromNullable(service),
      chunkRepo,
      TEST_WORKSPACE_ID,
      chunks,
      { extractGraph: true },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toHaveLength(1);
      const warning = result.value[0];
      expect(warning?.code).toBe("extraction_partial");
      if (warning?.code === "extraction_partial") {
        expect(warning.failedChunks).toBe(1);
        expect(warning.totalChunks).toBe(4);
        expect(warning.message).toContain("boom");
      }
    }
  });

  test("aborted run: maps to `aborted` warning", async () => {
    const chunks = makeChunks(10);
    const { service, chunkRepo } = makeFakeService({
      processed: 4,
      aborted: 6,
      failures: [],
    });
    const result = await maybeExtractGraphWarnings(
      fromNullable(service),
      chunkRepo,
      TEST_WORKSPACE_ID,
      chunks,
      { extractGraph: true },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toHaveLength(1);
      const warning = result.value[0];
      expect(warning?.code).toBe("aborted");
      expect(warning?.message).toContain("6");
    }
  });

  test("failures and abort both surface: two warnings", async () => {
    const chunks = makeChunks(10);
    const { service, chunkRepo } = makeFakeService({
      processed: 4,
      aborted: 5,
      failures: [{ item: chunks[0] as Chunk, error: new Error("boom") }],
    });
    const result = await maybeExtractGraphWarnings(
      fromNullable(service),
      chunkRepo,
      TEST_WORKSPACE_ID,
      chunks,
      { extractGraph: true },
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.map((w) => w.code)).toEqual([
        "extraction_partial",
        "aborted",
      ]);
    }
  });

  test("forwards completionModel and other options into extractChunks", async () => {
    const chunks = makeChunks(2);
    const controller = new AbortController();
    const { service, chunkRepo, calls } = makeFakeService();
    await maybeExtractGraphWarnings(
      fromNullable(service),
      chunkRepo,
      TEST_WORKSPACE_ID,
      chunks,
      {
        extractGraph: true,
        completionModel: "qwen3:4b",
        concurrency: 2,
        traceId: "trace-1",
        signal: controller.signal,
      },
    );
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.workspaceId).toBe(TEST_WORKSPACE_ID);
    expect(call?.chunks).toEqual(chunks);
    expect(call?.options.chunkRepo).toBe(chunkRepo);
    expect(call?.options.model).toBe("qwen3:4b");
    expect(call?.options.concurrency).toBe(2);
    expect(call?.options.traceId).toBe("trace-1");
    expect(call?.options.signal).toBe(controller.signal);
  });
});
