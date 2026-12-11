import { Alert, AlertDescription, AlertTitle, Button } from "@renkonos/ui";
import { AlertCircle, RotateCcw } from "lucide-react";
import type { IngestWebFailureError } from "~/server/services";
import { ProgressCard } from "./progress-card";
import { SuccessCard } from "./success-card";
import type { RunState } from "./types";
import type { VisibleRunningJob } from "./use-visible-running-job";
import {
  webIngestionErrorHelper,
  webIngestionErrorTitle,
} from "./web-ingestion-errors";

type WebIngestionRunPanelProps = {
  run: RunState;
  visibleRunningJob: VisibleRunningJob | null;
  canceling: boolean;
  cancelingJobId: string | null;
  cancel: () => Promise<void>;
  reset: () => void;
  onCancelJob: (jobId: string) => void;
};

export const WebIngestionRunPanel = ({
  run,
  visibleRunningJob,
  canceling,
  cancelingJobId,
  cancel,
  reset,
  onCancelJob,
}: WebIngestionRunPanelProps) => (
  <>
    {visibleRunningJob && (
      <ProgressCard
        startedAt={visibleRunningJob.startedAt}
        extractGraph={visibleRunningJob.extractGraph}
        status="running"
        canceling={cancelingJobId === visibleRunningJob.jobId}
        onCancel={() => onCancelJob(visibleRunningJob.jobId)}
        progress={visibleRunningJob.progress}
      />
    )}
    {run.kind === "running" && run.status === "queued" && (
      <ProgressCard
        startedAt={run.startedAt}
        extractGraph={run.extractGraph}
        status={run.status}
        enqueueDeduped={run.enqueueDeduped}
        queueAheadCount={run.queueAheadCount}
        runAfterMs={run.runAfterMs}
        canceling={canceling}
        onCancel={cancel}
        progress={run.progress}
      />
    )}
    {run.kind === "success" && (
      <SuccessCard result={run.result} onReset={reset} />
    )}
    {run.kind === "error" && (
      <IngestionErrorAlert error={run.error} onRetry={reset} />
    )}
  </>
);

type IngestionRunError = {
  code: IngestWebFailureError["code"];
  message: string;
  retryable: boolean;
};

type IngestionErrorAlertProps = {
  error: IngestionRunError;
  onRetry: () => void;
};

function IngestionErrorAlert({ error, onRetry }: IngestionErrorAlertProps) {
  return (
    <Alert variant="destructive">
      <AlertCircle className="size-4" />
      <AlertTitle>{webIngestionErrorTitle(error.code)}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p className="text-sm">{webIngestionErrorHelper(error.code)}</p>
        <p className="font-mono text-xs break-all opacity-70">
          {error.message}
        </p>
        {error.retryable && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RotateCcw className="mr-2 size-3.5" />
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
