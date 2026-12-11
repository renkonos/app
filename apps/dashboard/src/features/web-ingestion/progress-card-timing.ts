import {
  deriveIngestionEta,
  formatEtaLabel,
  formatIngestionTimingLine,
} from "~/lib/ingestion-timing";
import type { IngestionJobProgress } from "~/server/services";

type ProgressCardTimingInput = {
  elapsedMs: number;
  status: "queued" | "running";
  extractGraph: boolean;
  canceling?: boolean;
  progress?: IngestionJobProgress | null;
};

export type ProgressCardTiming = {
  etaLabel: string | null;
  timingLine: string | null;
};

export function progressCardTiming(
  input: ProgressCardTimingInput,
): ProgressCardTiming {
  if (input.status !== "running") {
    return { etaLabel: null, timingLine: null };
  }
  const etaMs = deriveIngestionEta({
    elapsedMs: input.elapsedMs,
    progress: input.progress,
    extractGraph: input.extractGraph,
    canceling: input.canceling,
  });
  return {
    etaLabel: formatEtaLabel(etaMs),
    timingLine: formatIngestionTimingLine({
      elapsedMs: input.elapsedMs,
      progress: input.progress,
      extractGraph: input.extractGraph,
      canceling: input.canceling,
    }),
  };
}
