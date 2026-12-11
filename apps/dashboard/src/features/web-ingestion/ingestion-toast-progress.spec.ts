import { describe, expect, test } from "bun:test";
import type { IngestionJobProgress } from "~/server/services";
import { resolveIngestionToastProgress } from "./ingestion-toast-progress";

const progress = (
  partial: Partial<IngestionJobProgress>,
): IngestionJobProgress => ({
  chunksTotal: 0,
  chunksEmbedded: 0,
  chunksEmbeddingFailed: 0,
  chunksExtracted: 0,
  chunksExtractionFailed: 0,
  chunksExtractionNeedsReview: 0,
  chunksPending: 0,
  heartbeat: null,
  phaseSummary: [],
  chunkRows: [],
  slowestChunks: [],
  failedChunks: [],
  observabilityWarnings: [],
  ...partial,
});

describe("resolveIngestionToastProgress", () => {
  test("queued jobs show queue copy with empty counts", () => {
    expect(
      resolveIngestionToastProgress({
        status: "queued",
        extractGraph: false,
        canceling: false,
        progress: null,
      }),
    ).toEqual({
      title: "Queued for ingestion…",
      chunksTotal: 0,
      chunksDone: 0,
      chunksFailed: 0,
    });
  });

  test("running without graph shows embedding counts", () => {
    expect(
      resolveIngestionToastProgress({
        status: "running",
        extractGraph: false,
        canceling: false,
        progress: progress({
          chunksTotal: 4,
          chunksEmbedded: 2,
          chunksEmbeddingFailed: 1,
        }),
      }),
    ).toEqual({
      title: "Embedding during ingestion…",
      chunksTotal: 4,
      chunksDone: 2,
      chunksFailed: 1,
    });
  });

  test("running with graph switches to extraction after embed completes", () => {
    expect(
      resolveIngestionToastProgress({
        status: "running",
        extractGraph: true,
        canceling: false,
        progress: progress({
          chunksTotal: 3,
          chunksEmbedded: 3,
          chunksExtracted: 1,
          chunksExtractionFailed: 1,
        }),
      }),
    ).toEqual({
      title: "Extracting graph during ingestion…",
      chunksTotal: 3,
      chunksDone: 1,
      chunksFailed: 1,
    });
  });

  test("canceling overrides phase title", () => {
    expect(
      resolveIngestionToastProgress({
        status: "running",
        extractGraph: true,
        canceling: true,
        progress: progress({ chunksTotal: 2, chunksEmbedded: 1 }),
      }).title,
    ).toBe("Pausing ingestion…");
  });
});
