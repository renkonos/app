import type { IngestionJobProgress } from "~/server/services";

export type IngestionToastProgressView = {
  title: string;
  chunksTotal: number;
  chunksDone: number;
  chunksFailed: number;
};

type ResolveIngestionToastProgressInput = {
  status: "queued" | "running";
  extractGraph: boolean;
  canceling: boolean;
  progress: IngestionJobProgress | null;
};

/**
 * Compact shelf copy + counts. Prefer graph-extraction progress once
 * embedding is done (or already advancing); otherwise show embed/queue.
 */
export function resolveIngestionToastProgress(
  input: ResolveIngestionToastProgressInput,
): IngestionToastProgressView {
  if (input.canceling) {
    return {
      title: "Pausing ingestion…",
      chunksTotal: input.progress?.chunksTotal ?? 0,
      chunksDone: 0,
      chunksFailed: 0,
    };
  }

  if (input.status === "queued") {
    return {
      title: "Queued for ingestion…",
      chunksTotal: 0,
      chunksDone: 0,
      chunksFailed: 0,
    };
  }

  const progress = input.progress;
  if (!progress || progress.chunksTotal === 0) {
    return {
      title: "Ingesting…",
      chunksTotal: 0,
      chunksDone: 0,
      chunksFailed: 0,
    };
  }

  const embedded = progress.chunksEmbedded + progress.chunksEmbeddingFailed;
  const embeddingDone = embedded >= progress.chunksTotal;
  const extractionStarted =
    progress.chunksExtracted + progress.chunksExtractionFailed > 0;

  return input.extractGraph && (embeddingDone || extractionStarted)
    ? {
        title: "Extracting graph during ingestion…",
        chunksTotal: progress.chunksTotal,
        chunksDone: progress.chunksExtracted,
        chunksFailed: progress.chunksExtractionFailed,
      }
    : {
        title: "Embedding during ingestion…",
        chunksTotal: progress.chunksTotal,
        chunksDone: progress.chunksEmbedded,
        chunksFailed: progress.chunksEmbeddingFailed,
      };
}
