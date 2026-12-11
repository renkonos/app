import { Card, CardContent } from "@renkonos/ui";
import { useElapsedMs } from "~/lib/ingestion-timing";
import type { IngestionJobProgress } from "~/server/services";
import { ProgressCardBody } from "./progress-card-body";
import { ProgressCardHeader } from "./progress-card-header";
import { ProgressCardTimeline } from "./progress-card-timeline";
import { progressCardTiming } from "./progress-card-timing";
import { activeStageIndex, ingestionStages } from "./stages";

type ProgressCardProps = {
  startedAt: number;
  extractGraph: boolean;
  status: "queued" | "running";
  enqueueDeduped?: boolean;
  queueAheadCount?: number;
  runAfterMs?: number;
  canceling?: boolean;
  onCancel?: () => void;
  progress?: IngestionJobProgress | null;
};

const scheduleFmt = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function ProgressCard({
  startedAt,
  extractGraph,
  status,
  enqueueDeduped,
  queueAheadCount,
  runAfterMs,
  canceling,
  onCancel,
  progress,
}: ProgressCardProps) {
  const elapsed = useElapsedMs(startedAt);

  const stages = ingestionStages(extractGraph);
  const active = status === "queued" ? 0 : activeStageIndex(elapsed, stages);
  const elapsedSecondsFormatted = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(elapsed / 1000);
  const progressPct =
    stages.length > 0 ? ((active + 1) / stages.length) * 100 : 0;
  const scheduledLater =
    status === "queued" &&
    typeof runAfterMs === "number" &&
    runAfterMs > Date.now();
  const queueLabel =
    typeof queueAheadCount === "number"
      ? queueAheadCount === 0
        ? "You're next in line."
        : `${queueAheadCount} job${queueAheadCount === 1 ? "" : "s"} ahead in the queue.`
      : null;
  const showTimeline = status === "running";
  const { etaLabel, timingLine } = progressCardTiming({
    elapsedMs: elapsed,
    status,
    extractGraph,
    canceling,
    progress,
  });

  return (
    <Card className="overflow-hidden rounded-xl border-border/60 bg-card shadow-md shadow-black/6 ring-1 ring-black/4 dark:shadow-black/30 dark:ring-white/6 py-0 gap-0">
      <ProgressCardHeader
        status={status}
        active={active}
        stages={stages}
        elapsedSecondsFormatted={elapsedSecondsFormatted}
        etaLabel={etaLabel}
        progressPct={progressPct}
        showTimeline={showTimeline}
      />
      <CardContent className="space-y-5 p-6">
        <ProgressCardBody
          status={status}
          extractGraph={extractGraph}
          enqueueDeduped={enqueueDeduped}
          queueLabel={queueLabel}
          scheduledLater={scheduledLater}
          runAfterMs={runAfterMs}
          canceling={canceling}
          onCancel={onCancel}
          progress={progress}
          scheduleFmt={scheduleFmt}
          timingLine={timingLine}
          timeline={<ProgressCardTimeline stages={stages} active={active} />}
        />
      </CardContent>
    </Card>
  );
}
