import { Button } from "@renkonos/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pause } from "lucide-react";
import { ExtractionProgressBar } from "~/components/extraction-progress-bar";
import { ACTIVE_INGESTIONS_QUERY_KEY } from "~/lib/active-ingestions-query";
import { fetchServerList } from "~/server/response";
import {
  type ActiveIngestionInfo,
  cancelIngestionJob,
  listActiveIngestions,
} from "~/server/services";
import { ingestionJobQueryOptions } from "./ingestion-job-query";
import { resolveIngestionToastProgress } from "./ingestion-toast-progress";

const POLL_FAST_MS = 1_000;
const POLL_SLOW_MS = 2_000;
const SHELF_MAX_VISIBLE = 3;

export { ACTIVE_INGESTIONS_QUERY_KEY } from "~/lib/active-ingestions-query";

export function IngestionToastShelf() {
  const query = useQuery<ActiveIngestionInfo[]>({
    queryKey: ACTIVE_INGESTIONS_QUERY_KEY,
    queryFn: () => fetchServerList(() => listActiveIngestions()),
    refetchOnWindowFocus: false,
    refetchInterval: (q) =>
      (q.state.data?.length ?? 0) > 0 ? POLL_FAST_MS : POLL_SLOW_MS,
  });
  const active = query.data ?? [];
  if (active.length === 0) return null;

  const visible = active.slice(0, SHELF_MAX_VISIBLE);
  const overflow = active.length - visible.length;

  return (
    <section
      className="fixed bottom-4 left-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 pointer-events-none"
      aria-label="Active artifact ingestion jobs"
    >
      {visible.map((run) => (
        <div
          key={`${run.workspaceId}:${run.jobId}`}
          className="pointer-events-auto"
        >
          <IngestionToastCard run={run} />
        </div>
      ))}
      {overflow > 0 && (
        <div className="pointer-events-auto rounded-md border border-border/60 bg-background/80 backdrop-blur-md px-3 py-1.5 text-xs text-muted-foreground text-center shadow-sm">
          + {overflow} more ingesting…
        </div>
      )}
    </section>
  );
}

type IngestionToastTitleProps = {
  run: ActiveIngestionInfo;
};

function IngestionToastTitle({ run }: IngestionToastTitleProps) {
  const label = run.title ?? "Ingesting artifact";
  return run.artifactId ? (
    <Link
      to="/w/$workspaceId/artifacts/$artifactId"
      params={{
        workspaceId: run.workspaceId,
        artifactId: run.artifactId,
      }}
      search={{ q: "", page: 1, limit: 25 }}
      className="hover:underline"
    >
      {label}
    </Link>
  ) : (
    <Link
      to="/w/$workspaceId/ingestion"
      params={{ workspaceId: run.workspaceId }}
      search={{ job: run.jobId }}
      className="hover:underline"
    >
      {label}
    </Link>
  );
}

type IngestionToastCardProps = {
  run: ActiveIngestionInfo;
};

function IngestionToastCard({ run }: IngestionToastCardProps) {
  const qc = useQueryClient();
  const cancelMutation = useMutation({
    mutationFn: () =>
      cancelIngestionJob({
        data: { workspaceId: run.workspaceId, jobId: run.jobId },
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ACTIVE_INGESTIONS_QUERY_KEY });
    },
  });
  const jobQuery = useQuery(
    ingestionJobQueryOptions(run.workspaceId, run.jobId),
  );
  const job = jobQuery.data;
  const progress =
    job?.kind === "queued" || job?.kind === "running" ? job.progress : null;
  const canceling = run.canceling || cancelMutation.isPending;
  const view = resolveIngestionToastProgress({
    status: run.status,
    extractGraph: run.extractGraph,
    canceling,
    progress,
  });
  const startedAtMs =
    (job?.kind === "queued" || job?.kind === "running"
      ? job.startedAtMs
      : null) ?? run.startedAtMs;

  return (
    <div className="rounded-lg border border-border/60 bg-background/95 backdrop-blur-md shadow-sm p-2 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-medium truncate flex-1 min-w-0">
          <IngestionToastTitle run={run} />
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-6 shrink-0"
          disabled={cancelMutation.isPending}
          onClick={() => cancelMutation.mutate()}
          aria-label="Cancel ingestion job"
          title="Cancel ingestion job"
        >
          <Pause className="size-3.5" aria-hidden />
        </Button>
      </div>
      <ExtractionProgressBar
        startedAtMs={startedAtMs}
        chunksTotal={view.chunksTotal}
        chunksExtracted={view.chunksDone}
        chunksFailed={view.chunksFailed}
        canceling={canceling}
        title={view.title}
        density="compact"
      />
    </div>
  );
}
