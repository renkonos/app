import * as React from "react";
import { formatBytes } from "~/lib/format-bytes";
import { formatDuration, formatRate } from "~/lib/format-duration";

/** Chunk counts sufficient for ETA derivation (full or lightweight). */
export type IngestionChunkCounts = {
  chunksTotal: number;
  chunksEmbedded: number;
  chunksEmbeddingFailed: number;
  chunksExtracted: number;
  chunksExtractionFailed: number;
  chunksExtractionNeedsReview: number;
};

export type DeriveLinearEtaInput = {
  elapsedMs: number;
  workDone: number;
  workTotal: number;
  canceling?: boolean;
};

export type DeriveIngestionEtaInput = {
  elapsedMs: number;
  progress: IngestionChunkCounts | null | undefined;
  extractGraph: boolean;
  canceling?: boolean;
};

export type DeriveIngestionDurationInput = {
  startedAt: string | null | undefined;
  finishedAt: string | null | undefined;
};

/** Linear extrapolation: avg rate × remaining work units. */
export function deriveLinearEta(input: DeriveLinearEtaInput): number | null {
  const { elapsedMs, workDone, workTotal, canceling = false } = input;
  if (canceling || workDone <= 0 || workTotal <= 0 || workDone >= workTotal) {
    return null;
  }
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  return Math.max(0, (elapsedMs / workDone) * (workTotal - workDone));
}

export function ingestionWorkUnits(
  progress: IngestionChunkCounts,
  extractGraph: boolean,
): { workDone: number; workTotal: number } {
  const workTotal = progress.chunksTotal * (extractGraph ? 2 : 1);
  const workDone =
    progress.chunksEmbedded +
    progress.chunksEmbeddingFailed +
    (extractGraph
      ? progress.chunksExtracted +
        progress.chunksExtractionFailed +
        progress.chunksExtractionNeedsReview
      : 0);
  return { workDone, workTotal };
}

/** Full-pipeline ETA (embed + optional graph extraction). */
export function deriveIngestionEta(
  input: DeriveIngestionEtaInput,
): number | null {
  const { progress, extractGraph, elapsedMs, canceling } = input;
  if (!progress || progress.chunksTotal <= 0) return null;
  const { workDone, workTotal } = ingestionWorkUnits(progress, extractGraph);
  return deriveLinearEta({ elapsedMs, workDone, workTotal, canceling });
}

export type DeriveExtractionEtaInput = {
  elapsedMs: number;
  chunksTotal: number;
  chunksExtracted: number;
  chunksFailed: number;
  canceling?: boolean;
};

/** Extraction-only ETA (artifact re-extract + toast shelf). */
export function deriveExtractionEta(
  input: DeriveExtractionEtaInput,
): number | null {
  const completed = input.chunksExtracted + input.chunksFailed;
  return deriveLinearEta({
    elapsedMs: input.elapsedMs,
    workDone: completed,
    workTotal: input.chunksTotal,
    canceling: input.canceling,
  });
}

export function deriveIngestionDurationMs(
  input: DeriveIngestionDurationInput,
): number | null {
  const { startedAt, finishedAt } = input;
  if (!startedAt || !finishedAt) return null;
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(finishedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  const durationMs = endMs - startMs;
  return durationMs >= 0 ? durationMs : null;
}

export const formatEtaLabel = (etaMs: number | null): string =>
  etaMs === null ? "Estimating…" : `ETA ~${formatDuration(etaMs)}`;

export const formatCompactEtaLabel = (etaMs: number | null): string | null =>
  etaMs === null ? null : `~${formatDuration(etaMs)} left`;

export const formatFinishedDurationLabel = (
  durationMs: number | null,
): string | null =>
  durationMs === null ? null : `Took ${formatDuration(durationMs)}`;

export const formatStorageImpactLabel = (
  storageBytes: number | null,
): string | null =>
  storageBytes === null || storageBytes <= 0
    ? null
    : `Stored ${formatBytes(storageBytes)}`;

export type FormatIngestionFootprintInput = {
  durationMs: number | null | undefined;
  storageBytes: number | null | undefined;
};

/** "Took … · Stored …" line for finished ingest rows. */
export function formatIngestionFootprintLine(
  input: FormatIngestionFootprintInput,
): string | null {
  const parts = [
    input.durationMs != null
      ? formatFinishedDurationLabel(input.durationMs)
      : null,
    formatStorageImpactLabel(input.storageBytes ?? null),
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

type FormatIngestionTimingLineInput = {
  elapsedMs: number;
  progress: IngestionChunkCounts | null | undefined;
  extractGraph: boolean;
  canceling?: boolean;
};

/** Mono sub-line for progress cards: avg rate + elapsed + ETA. */
export function formatIngestionTimingLine(
  input: FormatIngestionTimingLineInput,
): string | null {
  const { progress, extractGraph, elapsedMs, canceling } = input;
  if (!progress || progress.chunksTotal <= 0) return null;
  const { workDone } = ingestionWorkUnits(progress, extractGraph);
  const avgPerUnit = formatRate(elapsedMs, workDone, "unit");
  const etaMs = deriveIngestionEta({
    elapsedMs,
    progress,
    extractGraph,
    canceling,
  });
  const parts = [
    avgPerUnit ? `avg ${avgPerUnit}` : null,
    `elapsed ${formatDuration(elapsedMs)}`,
    etaMs !== null ? `ETA ~${formatDuration(etaMs)}` : null,
  ].filter((s): s is string => s !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Live elapsed ms since `startedAtMs`. Pass `active: false` to freeze
 * (no interval) — use when the job already finished.
 */
export function useElapsedMs(startedAtMs: number, active = true): number {
  const [elapsed, setElapsed] = React.useState(() => Date.now() - startedAtMs);
  React.useEffect(() => {
    setElapsed(Date.now() - startedAtMs);
    if (!active) return;
    const id = setInterval(() => setElapsed(Date.now() - startedAtMs), 250);
    return () => clearInterval(id);
  }, [startedAtMs, active]);
  return elapsed;
}
