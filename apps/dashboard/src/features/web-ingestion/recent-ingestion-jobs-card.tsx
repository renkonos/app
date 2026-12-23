import { V } from "@authaz/vorpal-ts/fn";
import { match } from "@onrails/pattern";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  MetaLabel,
} from "@renkonos/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Ban, Clock3, ListTodo, RotateCcw, TriangleAlert } from "lucide-react";
import { InlineEmpty } from "~/components/inline-empty";
import { useViewer } from "~/hooks/use-viewer";
import { absoluteLong, relativeShort } from "~/lib/dates";
import { formatDuration } from "~/lib/format-duration";
import {
  deriveIngestionDurationMs,
  deriveIngestionEta,
  formatCompactEtaLabel,
  formatIngestionFootprintLine,
  useElapsedMs,
} from "~/lib/ingestion-timing";
import type { IngestionJobListItem } from "~/server/services";
import { ingestionJobQueryOptions } from "./ingestion-job-query";
import {
  ingestionJobBucket,
  isUnprocessedIngestionJob,
} from "./surfaced-ingestion-job-ids";

type RecentIngestionJobsCardProps = {
  workspaceId: string;
  items: IngestionJobListItem[];
  loading: boolean;
  onCancel?: (jobId: string) => void;
  cancelingJobId?: string | null;
  /**
   * Job ids already surfaced elsewhere (the batch result rows) — filtered out
   * here so the rail shows only OTHER in-flight jobs instead of duplicating them.
   */
  excludeJobIds?: string[];
};

function partitionJobs(
  items: IngestionJobListItem[],
  excludeJobIds: string[] | undefined,
) {
  const exclude = new Set(excludeJobIds ?? []);
  const queueItems = items.filter(
    (job) => !exclude.has(job.jobId) && isUnprocessedIngestionJob(job),
  );
  const buckets = V.groupBy(ingestionJobBucket, queueItems);
  return {
    queueItems,
    queuedJobs: buckets.queued ?? [],
    runningJobs: buckets.running ?? [],
  };
}

export function RecentIngestionJobsCard({
  workspaceId,
  items,
  loading,
  onCancel,
  cancelingJobId,
  excludeJobIds,
}: RecentIngestionJobsCardProps) {
  const { queueItems, queuedJobs, runningJobs } = partitionJobs(
    items,
    excludeJobIds,
  );

  return (
    <Card className="border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <ListTodo className="size-3.5 text-primary" aria-hidden />
          Job queue
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading ? (
          <p className="text-xs text-muted-foreground italic">Loading…</p>
        ) : queueItems.length === 0 ? (
          <InlineEmpty
            icon={
              <ListTodo
                className="size-3.5 text-muted-foreground/70"
                aria-hidden
              />
            }
          >
            No jobs waiting or running in this workspace.
          </InlineEmpty>
        ) : (
          <div className="space-y-4">
            {runningJobs.length > 0 ? (
              <section className="space-y-2">
                <h3 className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
                  Running now
                </h3>
                {runningJobs.map((job) => (
                  <JobRow
                    key={job.jobId}
                    workspaceId={workspaceId}
                    job={job}
                    onCancel={onCancel}
                    canceling={cancelingJobId === job.jobId}
                  />
                ))}
              </section>
            ) : null}

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
                  Queued jobs
                </h3>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {queuedJobs.length}
                </Badge>
              </div>
              {queuedJobs.length === 0 ? (
                <p className="text-xs text-muted-foreground italic">
                  No jobs waiting in the queue.
                </p>
              ) : (
                queuedJobs.map((job) => (
                  <JobRow
                    key={job.jobId}
                    workspaceId={workspaceId}
                    job={job}
                    onCancel={onCancel}
                    canceling={cancelingJobId === job.jobId}
                  />
                ))
              )}
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type JobRowProps = {
  workspaceId: string;
  job: IngestionJobListItem;
  onCancel?: (jobId: string) => void;
  canceling: boolean;
};

function JobRow({ workspaceId, job, onCancel, canceling }: JobRowProps) {
  const viewer = useViewer();
  const createdRelative = relativeShort(job.createdAt, viewer);
  const createdAbsolute = absoluteLong(job.createdAt, viewer);
  const host = hostnameOf(job.url);
  const cancelable = job.status === "queued" || job.status === "running";

  return (
    <article className="rounded-md border border-border/60 bg-secondary/70 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            {job.warningCount > 0 ? (
              <Badge variant="outline" className="font-mono text-[11px]">
                {job.warningCount} warning{job.warningCount === 1 ? "" : "s"}
              </Badge>
            ) : null}
            {job.resumed ? (
              <Badge variant="outline" className="font-mono text-[11px]">
                deduped
              </Badge>
            ) : null}
          </div>
          <h3 className="mt-2 text-sm font-medium line-clamp-2">
            {job.title || job.url}
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {host ? <span className="font-mono">{host}</span> : null}
            <MetaLabel title={createdAbsolute} suppressHydrationWarning>
              {createdRelative}
            </MetaLabel>
            <JobTiming workspaceId={workspaceId} job={job} />
          </div>
          {job.errorMessage ? (
            <p className="mt-2 text-xs text-muted-foreground line-clamp-2">
              {job.errorMessage}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {job.artifactId ? (
            <Link
              to="/w/$workspaceId/artifacts/$artifactId"
              params={{ workspaceId, artifactId: job.artifactId }}
              search={{ q: "", page: 1, limit: 25 }}
              className="inline-flex h-8 items-center justify-center rounded-md border border-border/60 bg-background px-2.5 text-xs font-medium hover:bg-muted"
            >
              Open
            </Link>
          ) : null}
          {cancelable && onCancel ? (
            <Button
              size="xs"
              variant="destructive"
              onClick={() => onCancel(job.jobId)}
              disabled={canceling}
            >
              <Ban className="size-3" />
              {canceling ? "Canceling…" : "Cancel"}
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

type StatusBadgeProps = {
  status: IngestionJobListItem["status"];
};

type StatusBadgeMeta = {
  variant: "outline" | "default" | "secondary" | "destructive";
  spin: boolean;
  showClock: boolean;
  showWarn: boolean;
};

/**
 * Status → badge styling, isolated as a pure function so it can be smoke
 * tested against unexpected values. The `.otherwise()` fallback keeps a
 * stale client build (one that doesn't yet know a server-side status)
 * from white-screening on a non-exhaustive match during a poll re-render.
 */
export const statusBadgeMeta = (status: string): StatusBadgeMeta =>
  match(status)
    .returnType<StatusBadgeMeta>()
    .with("queued", () => ({
      variant: "outline",
      spin: false,
      showClock: true,
      showWarn: false,
    }))
    .with("running", () => ({
      variant: "default",
      spin: true,
      showClock: false,
      showWarn: false,
    }))
    .with("succeeded", () => ({
      variant: "secondary",
      spin: false,
      showClock: false,
      showWarn: false,
    }))
    .with("failed", () => ({
      variant: "destructive",
      spin: false,
      showClock: false,
      showWarn: true,
    }))
    .with("canceled", () => ({
      variant: "outline",
      spin: false,
      showClock: false,
      showWarn: false,
    }))
    .otherwise(() => ({
      variant: "outline",
      spin: false,
      showClock: false,
      showWarn: false,
    }));

function StatusBadge({ status }: StatusBadgeProps) {
  const meta = statusBadgeMeta(status);
  return (
    <Badge variant={meta.variant} className="font-mono text-[11px]">
      {meta.showClock && <Clock3 className="size-3" />}
      {meta.spin && <RotateCcw className="size-3 animate-spin" />}
      {meta.showWarn && <TriangleAlert className="size-3" />}
      {status}
    </Badge>
  );
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

type JobTimingProps = { workspaceId: string; job: IngestionJobListItem };

function JobTiming({ workspaceId, job }: JobTimingProps) {
  const footprint = formatIngestionFootprintLine({
    durationMs: deriveIngestionDurationMs({
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    }),
    storageBytes: job.storageBytes,
  });
  if (footprint) {
    return <span className="font-mono tabular-nums">{footprint}</span>;
  }
  if (job.status !== "running" || !job.startedAt) return null;
  return <RunningJobTiming workspaceId={workspaceId} jobId={job.jobId} />;
}

type RunningJobTimingProps = { workspaceId: string; jobId: string };

/**
 * Sources progress + startedAt from the same shared per-job query
 * (`ingestionJobQueryOptions`) that drives the batch/upload progress card
 * and the floating shelf, so all three surfaces render the identical
 * numbers instead of racing independently-polled snapshots.
 */
function RunningJobTiming({ workspaceId, jobId }: RunningJobTimingProps) {
  const { data: job } = useQuery(ingestionJobQueryOptions(workspaceId, jobId));
  const active = job?.kind === "queued" || job?.kind === "running";
  const startedAtMs = active ? job.startedAtMs : null;
  const elapsed = useElapsedMs(startedAtMs ?? 0);
  if (!active || startedAtMs === null) return null;
  const etaMs = deriveIngestionEta({
    elapsedMs: elapsed,
    progress: job.progress,
    extractGraph: job.extractGraph,
  });
  const etaLabel = formatCompactEtaLabel(etaMs);
  return (
    <span className="font-mono tabular-nums">
      elapsed {formatDuration(elapsed)}
      {etaLabel ? ` · ${etaLabel}` : ""}
    </span>
  );
}
