import { match } from "@onrails/pattern";
import type { IngestionJobChildCounts } from "@renkonos/core";
import { Badge, EmbeddingIcon, GraphIcon, Progress } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import * as React from "react";
import {
  deriveIngestionEta,
  formatCompactEtaLabel,
  formatIngestionFootprintLine,
  useElapsedMs,
} from "~/lib/ingestion-timing";
import { useAppState } from "~/providers/app-state";
import type {
  BatchAggregate,
  BatchRow,
  BatchRowStatus,
} from "./batch-use-job-statuses";
import { ProgressCardChunkRow } from "./progress-card-chunk-row";

type BatchResultsProps = {
  rows: BatchRow[];
  aggregate: BatchAggregate;
};

type BatchResultRowProps = { row: BatchRow };

const STATUS_VARIANT: Record<
  BatchRowStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  queued: "outline",
  running: "default",
  succeeded: "secondary",
  failed: "destructive",
  canceled: "outline",
  error: "destructive",
};

export function BatchResults({ rows, aggregate }: BatchResultsProps) {
  if (rows.length === 0) return null;
  const pct =
    aggregate.total === 0
      ? 0
      : Math.round((aggregate.done / aggregate.total) * 100);
  return (
    <section aria-label="Batch progress" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
          <span>
            {aggregate.done}/{aggregate.total} done
            {aggregate.failed > 0 ? ` · ${aggregate.failed} failed` : ""}
          </span>
          <span className="tabular-nums">{pct}%</span>
        </div>
        <Progress value={pct} />
      </div>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row, index) => (
          <BatchResultRow key={row.jobId ?? `${row.url}-${index}`} row={row} />
        ))}
      </ul>
    </section>
  );
}

function BatchResultRow({ row }: BatchResultRowProps) {
  const { workspaceId } = useAppState();
  const [open, setOpen] = React.useState(false);
  const ChevronIcon = open ? ChevronDown : ChevronRight;
  return (
    <li className="rounded-md border border-border/60 bg-secondary/70">
      <div className="flex items-center justify-between gap-3 px-2 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          aria-expanded={open}
        >
          <ChevronIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate font-mono text-xs" title={row.url}>
            {row.url}
          </span>
        </button>
        <span className="flex shrink-0 items-center gap-2">
          {row.deduped && (
            <Badge variant="outline" className="font-mono text-[11px]">
              deduped
            </Badge>
          )}
          <BatchRowTiming row={row} />
          <BatchStatusBadge status={row.status} />
          {row.artifactId && (
            <Link
              to="/w/$workspaceId/artifacts/$artifactId"
              params={{ workspaceId, artifactId: row.artifactId }}
              search={{ q: "", page: 1, limit: 25 }}
              className="inline-flex h-6 items-center rounded-md border border-border/60 bg-background px-2 text-xs font-medium hover:bg-muted"
            >
              Open
            </Link>
          )}
        </span>
      </div>
      {open && (
        <div className="border-t border-border/60 px-3 py-2">
          <BatchRowDetail row={row} />
        </div>
      )}
    </li>
  );
}

/**
 * Collapses a batch row status into the three detail shapes the row can
 * render. Pure + exported so it can be smoke tested against unexpected
 * values; the `.otherwise()` fallback treats an unknown status as still
 * in-flight rather than throwing a non-exhaustive match mid-poll.
 */
export const batchRowDetailKind = (
  status: string,
): "terminal-error" | "succeeded" | "active" =>
  match(status)
    .returnType<"terminal-error" | "succeeded" | "active">()
    .withOneOf(["failed", "error", "canceled"], () => "terminal-error")
    .with("succeeded", () => "succeeded")
    .withEither("queued", "running", () => "active")
    .otherwise(() => "active");

function BatchRowDetail({ row }: BatchResultRowProps) {
  // Expander rows (zip/folder/git) stand for a fan-out, not one artifact —
  // chunk-level embedding/extraction progress is meaningless for them.
  if (row.children) return <BatchRowFanOut counts={row.children} />;
  return match(batchRowDetailKind(row.status))
    .returnType<React.ReactNode>()
    .with("terminal-error", () => (
      <p className="text-xs text-muted-foreground">
        {row.message ?? "No further detail."}
      </p>
    ))
    .with("succeeded", () => {
      const footprint = formatIngestionFootprintLine({
        durationMs: row.durationMs,
        storageBytes: row.storageBytes,
      });
      return row.stats ? (
        <div className="space-y-1">
          {footprint ? (
            <p className="font-mono text-xs text-muted-foreground tabular-nums">
              {footprint}
            </p>
          ) : null}
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {row.stats.chunkCount} chunks · {row.stats.embeddingCount}{" "}
            embeddings
            {row.extractGraph
              ? ` · ${row.stats.entityCount} entities · ${row.stats.relationCount} relations`
              : ""}
          </p>
        </div>
      ) : (
        <BatchRowWaiting />
      );
    })
    .with("active", () =>
      row.progress && row.progress.chunksTotal > 0 ? (
        <div className="flex flex-col gap-2">
          <BatchRunningEta row={row} as="p" />
          <ProgressCardChunkRow
            icon={<EmbeddingIcon className="size-3.5" aria-hidden />}
            label="Embeddings"
            done={row.progress.chunksEmbedded}
            failed={row.progress.chunksEmbeddingFailed}
            total={row.progress.chunksTotal}
          />
          {row.extractGraph && (
            <ProgressCardChunkRow
              icon={<GraphIcon className="size-3.5" aria-hidden />}
              label="Graph extraction"
              done={row.progress.chunksExtracted}
              failed={row.progress.chunksExtractionFailed}
              needsReview={row.progress.chunksExtractionNeedsReview}
              total={row.progress.chunksTotal}
            />
          )}
        </div>
      ) : (
        <BatchRowWaiting />
      ),
    )
    .exhaustive();
}

function BatchRowWaiting() {
  return <p className="text-xs text-muted-foreground">Waiting to start…</p>;
}

type BatchRowFanOutProps = { counts: IngestionJobChildCounts };

/**
 * Detail view for an expander row: live per-status counts of the child jobs
 * it fanned out to, with a bar over terminal-vs-total.
 */
function BatchRowFanOut({ counts }: BatchRowFanOutProps) {
  if (counts.total === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No files were enqueued from this batch.
      </p>
    );
  }
  const done = counts.succeeded + counts.failed + counts.canceled;
  const pct = Math.round((done / counts.total) * 100);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
        <span>
          {done}/{counts.total} files
          {counts.failed > 0 ? ` · ${counts.failed} failed` : ""}
        </span>
        <span>{pct}%</span>
      </div>
      <Progress value={pct} />
      <p className="font-mono text-xs text-muted-foreground tabular-nums">
        {counts.queued} queued · {counts.running} running · {counts.succeeded}{" "}
        succeeded · {counts.failed} failed
        {counts.canceled > 0 ? ` · ${counts.canceled} canceled` : ""}
      </p>
    </div>
  );
}

type BatchRowTimingProps = { row: BatchRow };

function BatchRowTiming({ row }: BatchRowTimingProps) {
  if (row.status === "succeeded") {
    const footprint = formatIngestionFootprintLine({
      durationMs: row.durationMs,
      storageBytes: row.storageBytes,
    });
    return footprint ? (
      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
        {footprint}
      </span>
    ) : null;
  }
  if (row.status !== "running" || !row.progress) return null;
  return <BatchRunningEta row={row} />;
}

type BatchRunningEtaProps = {
  row: BatchRow;
  as?: "span" | "p";
};

function BatchRunningEta({ row, as: Tag = "span" }: BatchRunningEtaProps) {
  const elapsed = useElapsedMs(row.startedAtMs ?? 0);
  if (!row.startedAtMs) return null;
  const etaMs = deriveIngestionEta({
    elapsedMs: elapsed,
    progress: row.progress,
    extractGraph: row.extractGraph ?? false,
  });
  const label = formatCompactEtaLabel(etaMs);
  return !label ? null : (
    <Tag className="font-mono text-[11px] text-muted-foreground tabular-nums">
      {label}
    </Tag>
  );
}

type BatchStatusBadgeProps = { status: BatchRowStatus };

function BatchStatusBadge({ status }: BatchStatusBadgeProps) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className="font-mono text-[11px]">
      {status === "running" && <RotateCcw className="size-3 animate-spin" />}
      {status === "queued" && <Clock3 className="size-3" />}
      {(status === "failed" || status === "error") && (
        <TriangleAlert className="size-3" />
      )}
      {status}
    </Badge>
  );
}
