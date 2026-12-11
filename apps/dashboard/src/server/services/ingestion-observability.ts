import type { WorkerHeartbeatMetadata } from "@renkonos/core";
import type {
  ChunkTelemetryRow,
  PhaseDurationSummary,
} from "@renkonos/storage";
import type { IngestionJobProgressWarning } from "./dto";

const SLOW_EXTRACTION_CHUNK_MS = 120_000;
const LARGE_CHUNK_INPUT_CHARS = 8_000;

type BuildWarningsInput = {
  extractGraph: boolean;
  extractionConcurrency?: number;
  extractionProvider?: string | null;
  chunks: ChunkTelemetryRow[];
  phaseSummary: PhaseDurationSummary[];
  heartbeat: WorkerHeartbeatMetadata | null;
  maxInputChars?: number;
};

type EventInputCharsPhase = {
  inputChars: number | null;
  phase: string;
};

function globalObservabilityWarnings(
  input: BuildWarningsInput,
): IngestionJobProgressWarning[] {
  const warnings: IngestionJobProgressWarning[] = [];
  if (
    input.extractGraph &&
    input.extractionProvider === "ollama" &&
    (input.extractionConcurrency ?? 1) > 1
  ) {
    warnings.push({
      code: "ollama_extraction_high_concurrency",
      message:
        "CPU-bound Ollama extraction is running with concurrency greater than 1; this can stall progress on a single host.",
      severity: "warning",
    });
  }
  const extractionPhase = input.phaseSummary.find(
    (row) => row.phase === "extraction.chunk",
  );
  if (
    extractionPhase &&
    extractionPhase.maxDurationMs >= SLOW_EXTRACTION_CHUNK_MS
  ) {
    warnings.push({
      code: "slow_extraction_phase",
      message: `Slowest extraction chunk took ${Math.round(extractionPhase.maxDurationMs / 1000)}s (model generation).`,
      severity: "info",
    });
  }
  if (input.heartbeat?.model?.toLowerCase().includes("embed")) {
    warnings.push({
      code: "embedding_only_extraction_model",
      message: `Selected extraction model "${input.heartbeat.model}" looks embedding-only.`,
      severity: "warning",
    });
  }
  if ((input.maxInputChars ?? 0) >= LARGE_CHUNK_INPUT_CHARS) {
    warnings.push({
      code: "large_chunk_input",
      message: `At least one chunk has ~${input.maxInputChars} characters of input; consider smaller chunk sizes for this model.`,
      severity: "info",
    });
  }
  return warnings;
}

function chunkObservabilityWarnings(
  chunks: ChunkTelemetryRow[],
): IngestionJobProgressWarning[] {
  const warnings: IngestionJobProgressWarning[] = [];
  for (const chunk of chunks) {
    if (
      chunk.extractionDurationMs != null &&
      chunk.extractionDurationMs >= SLOW_EXTRACTION_CHUNK_MS
    ) {
      warnings.push({
        code: "slow_extraction_chunk",
        message: `Chunk ${chunk.chunkIndex + 1} extraction took ${Math.round(chunk.extractionDurationMs / 1000)}s.`,
        severity: "warning",
        chunkIndex: chunk.chunkIndex,
      });
    }
    if (chunk.extractionError?.toLowerCase().includes("empty")) {
      warnings.push({
        code: "empty_model_output",
        message: `Chunk ${chunk.chunkIndex + 1} returned empty model output.`,
        severity: "warning",
        chunkIndex: chunk.chunkIndex,
      });
    }
    if (
      chunk.extractionError?.toLowerCase().includes("tool") ||
      chunk.extractionError?.toLowerCase().includes("parse")
    ) {
      warnings.push({
        code: "malformed_model_output",
        message: `Chunk ${chunk.chunkIndex + 1}: ${chunk.extractionError}`,
        severity: "warning",
        chunkIndex: chunk.chunkIndex,
      });
    }
  }
  return warnings;
}

export const buildIngestionObservabilityWarnings = (
  input: BuildWarningsInput,
): IngestionJobProgressWarning[] => [
  ...globalObservabilityWarnings(input),
  ...chunkObservabilityWarnings(input.chunks),
];

export const maxInputCharsFromEvents = (
  events: ReadonlyArray<EventInputCharsPhase>,
): number =>
  events.reduce(
    (max, event) =>
      event.phase !== "extraction.chunk" && event.phase !== "embedding.chunk"
        ? max
        : Math.max(max, event.inputChars ?? 0),
    0,
  );

export const pickSlowestChunks = (
  chunks: ChunkTelemetryRow[],
  limit = 5,
): ChunkTelemetryRow[] =>
  [...chunks]
    .sort((a, b) => {
      const aMs = Math.max(
        a.embeddingDurationMs ?? 0,
        a.extractionDurationMs ?? 0,
      );
      const bMs = Math.max(
        b.embeddingDurationMs ?? 0,
        b.extractionDurationMs ?? 0,
      );
      return bMs - aMs;
    })
    .slice(0, limit);

export const pickFailedChunks = (
  chunks: ChunkTelemetryRow[],
): ChunkTelemetryRow[] =>
  chunks.filter(
    (chunk) =>
      chunk.embeddingStatus === "failed" || chunk.extractionStatus === "failed",
  );
