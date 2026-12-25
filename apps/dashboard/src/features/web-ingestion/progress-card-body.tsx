import {
  Alert,
  AlertDescription,
  AlertTitle,
  EmbeddingIcon,
  GraphIcon,
} from "@renkonos/ui";
import { Shuffle } from "lucide-react";
import type { ReactNode } from "react";
import type { IngestionJobProgress } from "~/server/services";
import { IngestionJobDetailSection } from "./ingestion-job-detail-section";
import { ProgressCardCancelAction } from "./progress-card-cancel-action";
import { ProgressCardChunkRow } from "./progress-card-chunk-row";

type ProgressCardBodyProps = {
  status: "queued" | "running";
  extractGraph: boolean;
  enqueueDeduped?: boolean;
  queueLabel: string | null;
  scheduledLater: boolean;
  runAfterMs?: number;
  canceling?: boolean;
  onCancel?: () => void;
  progress?: IngestionJobProgress | null;
  scheduleFmt: Intl.DateTimeFormat;
  timingLine: string | null;
  timeline: ReactNode;
};

export function ProgressCardBody({
  status,
  extractGraph,
  enqueueDeduped,
  queueLabel,
  scheduledLater,
  runAfterMs,
  canceling,
  onCancel,
  progress,
  scheduleFmt,
  timingLine,
  timeline,
}: ProgressCardBodyProps) {
  const showTimeline = status === "running";

  return (
    <>
      {enqueueDeduped && (
        <Alert
          className="border-primary/35 bg-primary/5"
          role="status"
          aria-live="polite"
        >
          <Shuffle className="size-4" aria-hidden />
          <AlertTitle className="text-sm font-medium">
            Using existing queue entry
          </AlertTitle>
          <AlertDescription>
            This URL matches a request already in the queue. Showing progress
            for the existing job.
          </AlertDescription>
        </Alert>
      )}
      {status === "queued" && queueLabel && (
        <p
          className="text-sm leading-relaxed text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          {queueLabel}
        </p>
      )}
      {scheduledLater && runAfterMs != null && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Scheduled to start after{" "}
          <time
            className="font-mono text-foreground/90"
            dateTime={new Date(runAfterMs).toISOString()}
          >
            {scheduleFmt.format(new Date(runAfterMs))}
          </time>
          .
        </p>
      )}
      {onCancel ? (
        <ProgressCardCancelAction canceling={canceling} onCancel={onCancel} />
      ) : null}
      {showTimeline && progress && progress.chunksTotal > 0 ? (
        <section
          aria-label="Per-chunk progress"
          className="space-y-3 rounded-xl border border-border/50 bg-background/40 p-4"
        >
          {timingLine ? (
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {timingLine}
            </p>
          ) : null}
          <ProgressCardChunkRow
            icon={<EmbeddingIcon className="size-3.5" aria-hidden />}
            label="Embeddings"
            done={progress.chunksEmbedded}
            failed={progress.chunksEmbeddingFailed}
            total={progress.chunksTotal}
          />
          {extractGraph ? (
            <ProgressCardChunkRow
              icon={<GraphIcon className="size-3.5" aria-hidden />}
              label="Graph extraction"
              done={progress.chunksExtracted}
              failed={progress.chunksExtractionFailed}
              needsReview={progress.chunksExtractionNeedsReview}
              total={progress.chunksTotal}
            />
          ) : null}
        </section>
      ) : null}
      {showTimeline && progress && progress.chunksTotal > 0 ? (
        <IngestionJobDetailSection
          progress={progress}
          extractGraph={extractGraph}
        />
      ) : null}
      {showTimeline && timeline}
    </>
  );
}
