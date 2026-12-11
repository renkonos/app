import { cn, RenkonSpinner, TextShimmerLoader } from "@renkonos/ui";
import { buildEvalProgressMeta } from "./eval-eta";

type EvalProgressBarProps = {
  elapsedMs: number;
  scoredCount: number | null;
  plannedTotal: number | null;
  canceling?: boolean;
  title?: string;
  className?: string;
};

/**
 * Extraction-style progress strip for a live eval: fraction + avg rate +
 * elapsed + ETA, with a percent bar from journal keys.
 */
export function EvalProgressBar({
  elapsedMs,
  scoredCount,
  plannedTotal,
  canceling = false,
  title = "Scoring suite…",
  className,
}: EvalProgressBarProps) {
  const completed = scoredCount ?? 0;
  const total = plannedTotal ?? 0;
  const pct =
    total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const meta = buildEvalProgressMeta({
    elapsedMs,
    scoredCount,
    plannedTotal,
    canceling,
  });
  const label = canceling ? "Canceling…" : title;

  return (
    <div
      className={cn(
        "rounded-md border border-status-active/40 bg-status-active/5 p-3 text-sm",
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <RenkonSpinner
          className="size-4 shrink-0 text-status-active"
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium" title={label}>
            {canceling ? <span className="shimmer">{label}</span> : label}
          </div>
          <TextShimmerLoader
            size="sm"
            className="font-mono text-[11px]"
            text={meta.join(" · ")}
          />
        </div>
      </div>
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Eval scoring progress"
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-status-active/15"
      >
        <div
          className="h-full bg-status-active transition-[width] duration-300 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
