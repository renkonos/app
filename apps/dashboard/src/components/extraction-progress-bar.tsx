import { cn, RenkonSpinner } from "@renkonos/ui";
import * as React from "react";
import { formatDuration, formatRate } from "~/lib/format-duration";
import {
  deriveExtractionEta,
  formatCompactEtaLabel,
  useElapsedMs,
} from "~/lib/ingestion-timing";
export type ExtractionProgressBarProps = {
  startedAtMs: number;
  chunksTotal: number;
  chunksExtracted: number;
  chunksFailed: number;
  /** "Pausing…" state takes over the spinner label while true. */
  canceling?: boolean;
  /** Optional override for the row's main label. */
  title?: string;
  /** Visual density. `compact` is used by the floating shelf. */
  density?: "default" | "compact";
  className?: string;
};

/**
 * Reusable progress strip used by both the per-artifact panel and the
 * app-wide floating shelf. Shows chunks-done / total + ETA + a
 * spinner that flips its label to "Pausing…" while a cancel is
 * draining in-flight LLM calls.
 *
 * Rendering knobs:
 *  - `density="compact"` shrinks paddings + drops the elapsed/ETA
 *    sub-line for use in the floating shelf cards.
 *  - `title` overrides the default "Extracting graph…" label so the
 *    shelf can prefix the artifact name.
 */
type BuildExtractionMetaArgs = {
  chunksTotal: number;
  completed: number;
  chunksFailed: number;
  elapsed: number;
  canceling: boolean;
  compact: boolean;
};

/** No-progress window after which a still-"running" job is flagged stalled. */
const STALL_MS = 90_000;

/**
 * True when `completed` hasn't advanced for STALL_MS of elapsed time — a
 * likely-wedged run the user should pause/retry. Piggybacks the existing
 * elapsed tick (no extra timer). ponytail: client heuristic that surfaces a
 * non-ideal state; the durable fix is a server-side stuck-job reaper.
 */
function useStalled(
  completed: number,
  elapsedMs: number,
  canceling: boolean,
): boolean {
  const lastRef = React.useRef({ value: completed, atMs: elapsedMs });
  if (completed !== lastRef.current.value) {
    lastRef.current = { value: completed, atMs: elapsedMs };
  }
  return !canceling && elapsedMs - lastRef.current.atMs >= STALL_MS;
}

type StalledNoticeProps = { compact: boolean };

/** Amber "no progress for a while" hint shown when {@link useStalled} trips. */
const StalledNotice = ({ compact }: StalledNoticeProps) => (
  <p
    role="status"
    className="text-[11px] text-amber-600 dark:text-amber-500 animate-pulse motion-reduce:animate-none"
  >
    {compact
      ? "No progress for a while — may be stuck."
      : "No progress for a while — this run may be stuck. Pause and retry if it doesn't resume."}
  </p>
);

const buildExtractionMeta = (args: BuildExtractionMetaArgs): string[] => {
  const avgPerChunk = formatRate(args.elapsed, args.completed, "chunk");
  const etaMs = deriveExtractionEta({
    elapsedMs: args.elapsed,
    chunksTotal: args.chunksTotal,
    chunksExtracted: args.completed - args.chunksFailed,
    chunksFailed: args.chunksFailed,
    canceling: args.canceling,
  });
  const compactEta = args.compact ? formatCompactEtaLabel(etaMs) : null;
  return [
    args.chunksTotal > 0
      ? `${args.completed}/${args.chunksTotal} chunks`
      : "Preparing…",
    args.chunksFailed > 0 ? `${args.chunksFailed} failed` : null,
    avgPerChunk ? `avg ${avgPerChunk}` : null,
    compactEta,
    !args.compact ? `elapsed ${formatDuration(args.elapsed)}` : null,
    !args.compact && etaMs !== null ? `ETA ~${formatDuration(etaMs)}` : null,
  ].filter((s): s is string => s !== null);
};

export function ExtractionProgressBar({
  startedAtMs,
  chunksTotal,
  chunksExtracted,
  chunksFailed,
  canceling = false,
  title,
  density = "default",
  className,
}: ExtractionProgressBarProps) {
  const elapsed = useElapsedMs(startedAtMs);
  const completed = chunksExtracted + chunksFailed;
  const stalled = useStalled(completed, elapsed, canceling);
  const pct =
    chunksTotal > 0
      ? Math.min(100, Math.round((completed / chunksTotal) * 100))
      : 0;
  const compact = density === "compact";
  const label = canceling ? "Pausing…" : (title ?? "Extracting graph…");
  const meta = buildExtractionMeta({
    chunksTotal,
    completed,
    chunksFailed,
    elapsed,
    canceling,
    compact,
  });

  return (
    <div
      className={cn(
        "rounded-md border text-sm space-y-2",
        stalled
          ? "border-amber-500/50 bg-amber-500/5"
          : "border-primary/40 bg-primary/5",
        compact ? "p-2" : "p-3",
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <RenkonSpinner
          className={cn(
            "shrink-0",
            compact ? "size-3.5" : "size-4",
            canceling || stalled ? "text-amber-500" : "text-primary",
          )}
          aria-hidden
        />
        <div className="flex-1 min-w-0">
          <div className="font-medium truncate" title={label}>
            {label}
          </div>
          <div className="text-[11px] text-muted-foreground font-mono truncate">
            {meta.join(" · ")}
          </div>
        </div>
      </div>
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Extraction progress"
        className="h-1.5 w-full overflow-hidden rounded-full bg-primary/15"
      >
        <div
          className={cn(
            "h-full transition-[width] duration-300 ease-out",
            canceling || stalled ? "bg-amber-500" : "bg-primary",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      {stalled && <StalledNotice compact={compact} />}
    </div>
  );
}
