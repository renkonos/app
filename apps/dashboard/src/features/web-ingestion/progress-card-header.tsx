import {
  CardDescription,
  CardHeader,
  CardTitle,
  RenkonSpinner,
} from "@renkonos/ui";
import { Clock } from "lucide-react";
import type { Stage } from "./stages";

type ProgressCardHeaderProps = {
  status: "queued" | "running";
  active: number;
  stages: readonly Stage[];
  elapsedSecondsFormatted: string;
  etaLabel: string | null;
  progressPct: number;
  showTimeline: boolean;
};

export function ProgressCardHeader({
  status,
  active,
  stages,
  elapsedSecondsFormatted,
  etaLabel,
  progressPct,
  showTimeline,
}: ProgressCardHeaderProps) {
  const activeStage = stages[active];

  return (
    <CardHeader className="relative space-y-0 border-b border-border/40 bg-linear-to-br from-primary/9 via-card to-card px-6 pb-5 pt-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-primary">
              Step {Math.min(active + 1, stages.length)} of {stages.length}
            </span>
            {status === "queued" ? (
              <span className="text-[11px] text-muted-foreground">
                Waiting to start
              </span>
            ) : null}
          </div>
          <CardTitle className="font-display flex items-start gap-3 text-xl font-semibold tracking-tight text-balance md:text-2xl">
            <RenkonSpinner
              className="mt-1 size-5 shrink-0 text-primary"
              aria-hidden
            />
            <span>
              {status === "queued"
                ? "Queued for ingestion"
                : "Pipeline running"}
            </span>
          </CardTitle>
          {showTimeline && activeStage ? (
            <CardDescription className="text-sm font-normal text-muted-foreground">
              Current stage:{" "}
              <span className="font-medium text-foreground/90">
                {activeStage.label}
              </span>
            </CardDescription>
          ) : null}
        </div>
        <div
          className="flex shrink-0 items-center gap-2 self-start rounded-xl border border-border/60 bg-background/70 px-4 py-2.5 shadow-sm backdrop-blur-sm"
          aria-live="polite"
        >
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          <div className="text-right">
            <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {status === "queued" ? "Wait time" : "Elapsed"}
            </div>
            <div className="font-mono text-lg font-semibold tabular-nums leading-none tracking-tight text-foreground">
              {elapsedSecondsFormatted}
              <span className="text-xs font-normal text-muted-foreground">
                {" "}
                s
              </span>
            </div>
            {etaLabel ? (
              <div className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                {etaLabel}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {showTimeline && (
        <div
          className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-muted/70"
          role="progressbar"
          aria-valuenow={Math.round(progressPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Estimated progress through pipeline stages"
        >
          <div
            className="h-full rounded-full bg-linear-to-r from-primary/90 to-primary motion-safe:transition-[width] motion-safe:duration-700 motion-safe:ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}
    </CardHeader>
  );
}
