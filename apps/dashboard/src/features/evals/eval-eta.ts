import { formatDuration, formatRate } from "~/lib/format-duration";
import {
  deriveLinearEta,
  formatCompactEtaLabel,
  formatEtaLabel,
} from "~/lib/ingestion-timing";

export type DeriveEvalEtaInput = {
  elapsedMs: number;
  scoredCount: number | null | undefined;
  plannedTotal: number | null | undefined;
  canceling?: boolean;
};

/**
 * Same linear projection as extraction jobs: avg rate from wall elapsed ×
 * remaining journal keys. Null until the first score lands (or total unknown).
 */
export function deriveEvalEta(input: DeriveEvalEtaInput): number | null {
  const scored = input.scoredCount ?? 0;
  const total = input.plannedTotal ?? 0;
  return total <= 0
    ? null
    : deriveLinearEta({
        elapsedMs: input.elapsedMs,
        workDone: scored,
        workTotal: total,
        canceling: input.canceling,
      });
}

export type BuildEvalProgressMetaInput = DeriveEvalEtaInput & {
  /** Compact shelf-style: fraction + avg + `~Xm left` only. */
  compact?: boolean;
};

/**
 * Meta segments matching {@link buildExtractionMeta}:
 * `12/50 scored · avg 8.2s/q · elapsed 1m 40s · ETA ~3m`.
 */
export function buildEvalProgressMeta(
  input: BuildEvalProgressMetaInput,
): string[] {
  const scored = input.scoredCount ?? 0;
  const total = input.plannedTotal ?? 0;
  const compact = input.compact ?? false;
  const avgPerQ = formatRate(input.elapsedMs, scored, "q");
  const etaMs = deriveEvalEta(input);
  const compactEta = compact ? formatCompactEtaLabel(etaMs) : null;
  return [
    total > 0
      ? `${scored}/${total} scored`
      : scored > 0
        ? `${scored} scored`
        : "Preparing…",
    avgPerQ ? `avg ${avgPerQ}` : null,
    compactEta,
    !compact ? `elapsed ${formatDuration(input.elapsedMs)}` : null,
    !compact ? formatEtaLabel(etaMs) : null,
  ].filter((s): s is string => s !== null);
}

/** Single mono line for chrome / shimmer. */
export function formatEvalProgressLine(
  input: BuildEvalProgressMetaInput,
): string | null {
  const parts = buildEvalProgressMeta(input);
  return parts.length > 0 ? parts.join(" · ") : null;
}
