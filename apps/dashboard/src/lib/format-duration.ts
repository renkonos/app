/**
 * Compact ms-to-human duration: `120ms`, `1.4s`, `2m 17s`, `1h 5m`.
 *
 * Adapts unit to magnitude so a UI line that has to fit elapsed +
 * ETA + per-chunk rate doesn't overflow when a run drags into hours.
 * Sub-second values stay in `ms`; `1s..<10s` keeps a fractional digit
 * so a 1.4 s call doesn't round to `1s`; ≥10s rounds to whole seconds;
 * minutes / hours drop seconds when they're zero.
 *
 * Single source of truth for the dashboard. Anywhere a ms-scale
 * duration is rendered (extraction progress, ingestion success, run
 * summaries) should route through here so labels stay consistent.
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 10) return `${totalSec.toFixed(1)}s`;
  if (totalSec < 60) return `${Math.round(totalSec)}s`;
  const totalMin = Math.floor(totalSec / 60);
  const remainderSec = Math.round(totalSec - totalMin * 60);
  if (totalMin < 60) {
    return remainderSec > 0 ? `${totalMin}m ${remainderSec}s` : `${totalMin}m`;
  }
  const totalHr = Math.floor(totalMin / 60);
  const remainderMin = totalMin - totalHr * 60;
  return remainderMin > 0 ? `${totalHr}h ${remainderMin}m` : `${totalHr}h`;
}

/**
 * Per-unit rate label: `formatRate(1400, 3, "chunk")` → "470ms/chunk",
 * `formatRate(72_000, 3, "chunk")` → "24s/chunk".
 *
 * Returns `null` when the inputs can't yield a meaningful rate
 * (`count <= 0`, or non-finite). Callers should treat `null` as "no
 * data yet" — the progress bar uses it to skip the avg/chunk segment
 * before the first chunk completes.
 */
export function formatRate(
  ms: number,
  count: number,
  unit: string,
): string | null {
  if (!Number.isFinite(ms) || !Number.isFinite(count)) return null;
  if (count <= 0 || ms < 0) return null;
  return `${formatDuration(ms / count)}/${unit}`;
}
