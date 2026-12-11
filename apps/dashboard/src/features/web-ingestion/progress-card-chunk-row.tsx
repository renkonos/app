import type { ReactNode } from "react";

type ProgressCardChunkRowProps = {
  icon: ReactNode;
  label: string;
  done: number;
  failed: number;
  total: number;
  /** Chunks that exhausted retries and await manual re-extraction. */
  needsReview?: number;
};

export function ProgressCardChunkRow({
  icon,
  label,
  done,
  failed,
  total,
  needsReview = 0,
}: ProgressCardChunkRowProps) {
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-[12px] text-muted-foreground">
        <div className="flex items-center gap-1.5 font-medium text-foreground/80">
          {icon}
          <span>{label}</span>
        </div>
        <div className="font-mono tabular-nums">
          {done}/{total}
          {failed > 0 ? (
            <span className="ml-1.5 text-destructive">({failed} failed)</span>
          ) : null}
          {needsReview > 0 ? (
            <span className="ml-1.5 text-status-active">
              ({needsReview} needs review)
            </span>
          ) : null}
        </div>
      </div>
      <div
        className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-muted/70"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label} progress: ${done} of ${total} chunks`}
      >
        <div
          className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-500 motion-safe:ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
