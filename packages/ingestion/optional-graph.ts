import { type Maybe, match } from "@onrails/maybe";
import { okAsync, type ResultAsync } from "@onrails/result";
import type {
  Chunk,
  IngestionTelemetryContext,
  IngestionWarning,
  PartialPoolRun,
} from "@renkonos/core";
import type { ExtractionService } from "@renkonos/graph";
import type { ChunkRepository } from "@renkonos/storage";

export type OptionalGraphExtractionOptions = {
  extractGraph?: boolean;
  completionModel?: string;
  concurrency?: number;
  telemetryContext?: IngestionTelemetryContext;
  traceId?: string;
  signal?: AbortSignal;
};

type ExtractionWarningInput = {
  failed: number;
  totalChunks: number;
  firstError: string | undefined;
};

const buildExtractionPartialWarning = (
  input: ExtractionWarningInput,
): IngestionWarning => ({
  code: "extraction_partial",
  message: `graph extraction failed for ${input.failed}/${input.totalChunks} chunk(s); first error: ${input.firstError ?? "unknown"}`,
  failedChunks: input.failed,
  totalChunks: input.totalChunks,
});

const buildAbortedWarning = (aborted: number): IngestionWarning => ({
  code: "aborted",
  message: `caller aborted mid-extraction; ${aborted} chunk(s) skipped`,
});

const warningsFromPoolRun = (
  run: PartialPoolRun<Chunk>,
  totalChunks: number,
): IngestionWarning[] => {
  const warnings: IngestionWarning[] = [];
  if (run.failures.length > 0) {
    warnings.push(
      buildExtractionPartialWarning({
        failed: run.failures.length,
        totalChunks,
        firstError: run.failures[0]?.error.message,
      }),
    );
  }
  if (run.aborted > 0) {
    warnings.push(buildAbortedWarning(run.aborted));
  }
  return warnings;
};

/**
 * Optional graph extraction during ingest — the ingest-side *policy* over
 * {@link ExtractionService.extractChunks} (which owns the fan-out):
 * failures become warnings, not fatal ingest errors.
 */
export const maybeExtractGraphWarnings = (
  extractionService: Maybe<ExtractionService>,
  chunkRepo: ChunkRepository,
  workspaceId: string,
  chunkData: Chunk[],
  options: OptionalGraphExtractionOptions,
): ResultAsync<IngestionWarning[], Error> =>
  !options.extractGraph
    ? okAsync([])
    : match(
        extractionService,
        (service) =>
          service
            .extractChunks(chunkData, workspaceId, {
              chunkRepo,
              model: options.completionModel,
              traceId: options.traceId,
              concurrency: options.concurrency,
              signal: options.signal,
              telemetryContext: options.telemetryContext,
            })
            .map((run) => warningsFromPoolRun(run, chunkData.length)),
        () => okAsync([]),
      );
