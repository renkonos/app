import { formatDbEndpoint } from "@renkonos/core";
import { Badge, IdChip } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { FlaskConical } from "lucide-react";
import { InlineEmpty } from "~/components/inline-empty";
import { useViewer } from "~/hooks/use-viewer";
import { absoluteLong, relativeShort } from "~/lib/dates";
import type { EvalRunDto, EvalRunnerSnapshot } from "~/server/services";
import {
  formatDurationMs,
  getEvalRunMetricPills,
  getEvalRunModelTags,
  getEvalRunScope,
  recordedEvalStatus,
  runHasTargetEnvMismatch,
} from "./eval-format";
import { PillValue } from "./eval-pill-value";
import { EvalStatusBadge } from "./eval-status-badge";

export type LiveEvalPin = {
  id: string;
  suite: string;
  targetEnv: string;
  status: EvalRunnerSnapshot["status"];
  startedAt: number;
};

type EvalRunsListProps = {
  workspaceId: string;
  runs: EvalRunDto[];
  live: LiveEvalPin | null;
};

type RunRowProps = {
  workspaceId: string;
  hrefId: string;
  suite: string;
  targetEnv: string;
  status: EvalRunnerSnapshot["status"] | "completed";
  whenIso: string;
  whenPrefix?: string;
  sha?: string | null;
  mismatch?: boolean;
  run?: EvalRunDto;
};

const RunRow = ({
  workspaceId,
  hrefId,
  suite,
  targetEnv,
  status,
  whenIso,
  whenPrefix,
  sha,
  mismatch,
  run,
}: RunRowProps) => {
  const viewer = useViewer();
  const metricPills = run ? getEvalRunMetricPills(run.payload) : [];
  const modelTags = run ? getEvalRunModelTags(run.payload) : [];
  const scope = run ? getEvalRunScope(run.payload) : null;
  const dbEndpoint = run?.payload.dbEndpoint
    ? formatDbEndpoint(run.payload.dbEndpoint)
    : null;
  const workspaceTag = run?.workspaceTag ?? null;
  const durationMs =
    run?.payload.kind === "eval-terminal" ? run.payload.durationMs : null;

  return (
    <li>
      <Link
        to="/w/$workspaceId/evals/$runId"
        params={{ workspaceId, runId: hrefId }}
        className="flex w-full flex-col gap-2.5 rounded-lg border border-border/60 bg-secondary/50 p-3.5 transition-all hover:border-border hover:bg-secondary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="font-mono text-[11px] font-medium"
            >
              {suite}
            </Badge>
            <span className="font-mono text-[11px] text-muted-foreground">
              {targetEnv}
            </span>
            <EvalStatusBadge status={status} />
            {mismatch && (
              <Badge
                variant="destructive"
                className="font-mono text-[11px]"
                title="targetEnv label disagrees with DATABASE_URL host shape"
              >
                label≠host
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
            {durationMs != null && (
              <span className="rounded bg-muted/60 px-1.5 py-0.5 text-foreground">
                {formatDurationMs(durationMs)}
              </span>
            )}
            <span
              title={absoluteLong(whenIso, viewer)}
              suppressHydrationWarning
            >
              {whenPrefix}
              {relativeShort(whenIso, viewer)}
            </span>
            {sha ? <IdChip>{sha.slice(0, 7)}</IdChip> : null}
            {sha === null && <IdChip>no-sha</IdChip>}
          </div>
        </div>

        {metricPills.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/40 bg-background/60 px-3 py-1.5 font-mono text-xs">
            {metricPills.map((pill, i) => (
              <div key={pill.label} className="flex items-center gap-1">
                <span className="text-muted-foreground">{pill.label}:</span>
                <PillValue $highlight={pill.highlight}>{pill.value}</PillValue>
                {i < metricPills.length - 1 && (
                  <span className="ml-1 text-border">·</span>
                )}
              </div>
            ))}
          </div>
        ) : status === "running" ? (
          <div className="flex items-center gap-2 rounded-md border border-border/40 bg-background/60 px-3 py-1.5 font-mono text-xs text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-status-active" />
            <span>Suite running — live progress stream available</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
          {modelTags.map((tag) => (
            <span key={tag} className="text-foreground/80">
              {tag}
            </span>
          ))}
          {scope && <span>{scope}</span>}
          {dbEndpoint && <span>{dbEndpoint}</span>}
          {workspaceTag && (
            <span className="rounded bg-muted/40 px-1.5 py-0.5">
              {workspaceTag}
            </span>
          )}
        </div>
      </Link>
    </li>
  );
};

export function EvalRunsList({ workspaceId, runs, live }: EvalRunsListProps) {
  const liveNotInHistory =
    live && live.status === "running" && !runs.some((r) => r.id === live.id);

  if (!liveNotInHistory && runs.length === 0) {
    return (
      <InlineEmpty icon={<FlaskConical className="size-3.5" aria-hidden />}>
        No recorded runs yet. Start a suite above, or{" "}
        <code className="font-mono text-xs">bun cli eval hotpot</code>.
      </InlineEmpty>
    );
  }

  return (
    <ul className="flex flex-col gap-2.5">
      {liveNotInHistory && (
        <RunRow
          workspaceId={workspaceId}
          hrefId={live.id}
          suite={live.suite}
          targetEnv={live.targetEnv}
          status={live.status}
          whenIso={new Date(live.startedAt).toISOString()}
          whenPrefix="started "
        />
      )}
      {runs.map((run) => {
        const liveMatch = live?.id === run.id ? live : null;
        const status = liveMatch?.status ?? recordedEvalStatus(run);
        return (
          <RunRow
            key={run.id}
            workspaceId={workspaceId}
            hrefId={run.id}
            suite={run.suite}
            targetEnv={run.targetEnv}
            status={status}
            whenIso={run.createdAt}
            sha={run.gitSha}
            mismatch={runHasTargetEnvMismatch(run)}
            run={run}
          />
        );
      })}
    </ul>
  );
}
