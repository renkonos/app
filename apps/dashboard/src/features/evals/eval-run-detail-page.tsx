import { formatDbEndpoint } from "@renkonos/core";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  IdChip,
  MetaLabel,
  RenkonSpinner,
  SegmentedControl,
  type SegmentedControlOption,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  TextShimmerLoader,
} from "@renkonos/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { Ban, MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { InlineEmpty } from "~/components/inline-empty";
import { useViewer } from "~/hooks/use-viewer";
import { absoluteLong, relativeShort } from "~/lib/dates";
import { useElapsedMs } from "~/lib/ingestion-timing";
import type {
  EvalComparisonDto,
  EvalRunDto,
  EvalRunnerSnapshot,
} from "~/server/services";
import { createConversation } from "~/server/services";
import { ComparisonPanel } from "./eval-comparison-panel";
import { formatEvalProgressLine } from "./eval-eta";
import {
  formatDurationMs,
  formatRunLine,
  getEvalRunMetricPills,
  getEvalRunModelTags,
  getEvalRunScope,
  isComparableEvalPayload,
  recordedEvalStatus,
  runHasTargetEnvMismatch,
} from "./eval-format";
import { EvalLogPanel } from "./eval-log-panel";
import { MetricsSection } from "./eval-metrics-section";
import { PillValue } from "./eval-pill-value";
import { EvalProgressBar } from "./eval-progress-bar";
import { type EvalDisplayStatus, EvalStatusBadge } from "./eval-status-badge";
import {
  useCancelEvalRun,
  useEvalRunProgress,
  useRefreshEvalHistoryOnTerminal,
} from "./use-eval-run";

export type EvalDetailTab = "summary" | "logs" | "annotations" | "compare";

export type EvalDetailSearch = {
  tab?: EvalDetailTab;
  baseline?: string;
};

type EvalRunDetailPageProps = {
  workspaceId: string;
  runId: string;
  recorded: EvalRunDto | null;
  peers: EvalRunDto[];
  comparison:
    | {
        baseline: EvalRunDto;
        candidate: EvalRunDto;
        comparison: EvalComparisonDto;
      }
    | { error: string }
    | null;
  search: EvalDetailSearch;
  onSearchChange: (next: EvalDetailSearch) => void;
};

type DetailStatus = EvalDisplayStatus | "unknown";

const TAB_OPTIONS: readonly SegmentedControlOption<EvalDetailTab>[] = [
  { value: "summary", label: "Summary" },
  { value: "logs", label: "Logs" },
  { value: "annotations", label: "Notes" },
  { value: "compare", label: "Compare" },
];

function resolveStatus(
  live: EvalRunnerSnapshot | null | undefined,
  recorded: EvalRunDto | null,
): DetailStatus {
  if (live) return live.status;
  if (recorded) return recordedEvalStatus(recorded);
  return "unknown";
}

type PayloadSummaryProps = { run: EvalRunDto };

function PayloadSummary({ run }: PayloadSummaryProps) {
  const { payload } = run;
  switch (payload.kind) {
    case "hotpot-per-arm":
      return (
        <dl className="grid gap-2 font-mono text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">embedding</dt>
            <dd>{payload.embeddingModel}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">completion</dt>
            <dd>{payload.completionModel}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">corpus / questions</dt>
            <dd>
              {payload.corpusSize} / {payload.questionsTotal} (ingested{" "}
              {payload.questionsIngested}, dropped {payload.questionsDropped})
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">searchLimit</dt>
            <dd>{payload.searchLimit}</dd>
          </div>
        </dl>
      );
    case "hotpot-answers":
      return (
        <dl className="grid gap-2 font-mono text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">model</dt>
            <dd>{payload.model}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">judge</dt>
            <dd>{payload.judgeModel}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">scored</dt>
            <dd>
              {payload.questionsScored} / {payload.questionsTotal}
            </dd>
          </div>
        </dl>
      );
    case "longmemeval":
      return (
        <dl className="grid gap-2 font-mono text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">model</dt>
            <dd>{payload.model}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">arms</dt>
            <dd>{payload.arms.map((a) => a.arm).join(", ")}</dd>
          </div>
        </dl>
      );
    case "eval-terminal":
      return (
        <dl className="grid gap-2 font-mono text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">outcome</dt>
            <dd>{payload.outcome}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">exitCode</dt>
            <dd>{payload.exitCode ?? "—"}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">error</dt>
            <dd>{payload.errorMessage ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">duration</dt>
            <dd>{formatDurationMs(payload.durationMs)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">logTail</dt>
            <dd>{payload.logTail.length} lines</dd>
          </div>
        </dl>
      );
  }
}

type AnnotationsProps = {
  recorded: EvalRunDto | null;
  live: EvalRunnerSnapshot | null | undefined;
  comparison: EvalRunDetailPageProps["comparison"];
};

function AnnotationsPanel({ recorded, live, comparison }: AnnotationsProps) {
  const notes: string[] = [];
  if (recorded && runHasTargetEnvMismatch(recorded)) {
    notes.push(
      `targetEnv=${recorded.targetEnv} disagrees with DATABASE_URL host shape${
        recorded.payload.dbEndpoint
          ? ` (${formatDbEndpoint(recorded.payload.dbEndpoint)})`
          : ""
      }.`,
    );
  }
  if (live?.errorMessage) notes.push(live.errorMessage);
  if (comparison && "error" in comparison) notes.push(comparison.error);
  if (comparison && "comparison" in comparison) {
    for (const m of comparison.comparison.mismatches) notes.push(m);
  }
  switch (recorded?.payload.kind) {
    case "hotpot-per-arm":
      for (const arm of recorded.payload.arms) {
        if (arm.status === "skipped") {
          notes.push(
            `${arm.arm}: skipped${arm.reason ? ` — ${arm.reason}` : ""}`,
          );
        }
      }
      break;
    case "longmemeval":
      for (const n of recorded.payload.notes) notes.push(n);
      if (
        recorded.payload.variant === "oracle" &&
        recorded.payload.arms.length > 1
      ) {
        notes.push(
          "Oracle A/B is blind (+0.0pp by construction) — treat multi-arm deltas as invalid.",
        );
      }
      break;
    case "eval-terminal":
      notes.push(
        `Terminal ${recorded.payload.outcome}${
          recorded.payload.exitCode != null
            ? ` (exit ${recorded.payload.exitCode})`
            : ""
        }${recorded.payload.errorMessage ? ` — ${recorded.payload.errorMessage}` : ""}`,
      );
      break;
  }
  return notes.length === 0 ? (
    <InlineEmpty>No notes for this run.</InlineEmpty>
  ) : (
    <div className="flex flex-col gap-2">
      {notes.map((n) => (
        <Alert key={n}>
          <AlertDescription className="font-mono text-[11px]">
            {n}
          </AlertDescription>
        </Alert>
      ))}
    </div>
  );
}

type CompareTabProps = {
  recorded: EvalRunDto;
  peers: EvalRunDto[];
  search: EvalDetailSearch;
  comparison: EvalRunDetailPageProps["comparison"];
  onSearchChange: (next: EvalDetailSearch) => void;
};

function CompareTab({
  recorded,
  peers,
  search,
  comparison,
  onSearchChange,
}: CompareTabProps) {
  if (!isComparableEvalPayload(recorded)) {
    return (
      <InlineEmpty>
        Failed/canceled runs have no metrics to compare.
      </InlineEmpty>
    );
  }
  const comparable = peers.filter(
    (r) =>
      r.id !== recorded.id &&
      isComparableEvalPayload(r) &&
      r.payload.kind === recorded.payload.kind,
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="font-mono text-xs text-muted-foreground">
        candidate: {formatRunLine(recorded)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={search.baseline}
          onValueChange={(baseline) => {
            if (!baseline) return;
            onSearchChange({ ...search, baseline, tab: "compare" });
          }}
        >
          <SelectTrigger className="min-w-72 max-w-full">
            <SelectValue placeholder="Baseline run" />
          </SelectTrigger>
          <SelectContent>
            {comparable.map((run) => (
              <SelectItem key={run.id} value={run.id}>
                {formatRunLine(run)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {search.baseline && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              onSearchChange({ ...search, baseline: undefined, tab: "compare" })
            }
          >
            Clear
          </Button>
        )}
      </div>
      {comparable.length === 0 && (
        <InlineEmpty>
          No prior runs of kind {recorded.payload.kind} to compare against.
        </InlineEmpty>
      )}
      {comparison && "error" in comparison && (
        <Alert variant="destructive">
          <AlertDescription>{comparison.error}</AlertDescription>
        </Alert>
      )}
      {comparison && "comparison" in comparison && (
        <ComparisonPanel
          comparison={comparison.comparison}
          baselineLabel={formatRunLine(comparison.baseline)}
          candidateLabel={formatRunLine(comparison.candidate)}
        />
      )}
    </div>
  );
}

type SummaryTabProps = {
  status: DetailStatus;
  durationMs: number | null;
  finishedAt: number | null;
  recorded: EvalRunDto | null;
  scoredCount: number | null;
  plannedTotal: number | null;
  cancelPending: boolean;
};

const SummaryTab = ({
  status,
  durationMs,
  finishedAt,
  recorded,
  scoredCount,
  plannedTotal,
  cancelPending,
}: SummaryTabProps) => {
  const metricPills = recorded ? getEvalRunMetricPills(recorded.payload) : [];
  const modelTags = recorded ? getEvalRunModelTags(recorded.payload) : [];
  const scope = recorded ? getEvalRunScope(recorded.payload) : null;

  return (
    <div className="flex flex-col gap-4">
      {status === "running" && durationMs != null ? (
        <EvalProgressBar
          elapsedMs={durationMs}
          scoredCount={scoredCount}
          plannedTotal={plannedTotal}
          canceling={cancelPending}
        />
      ) : (
        <Card className="border-border/50">
          <CardContent className="flex flex-col gap-3 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {status === "succeeded" || status === "completed" ? (
                  <EvalStatusBadge
                    status={status === "completed" ? "completed" : "succeeded"}
                  />
                ) : status === "failed" || status === "canceled" ? (
                  <EvalStatusBadge status={status} />
                ) : (
                  <EvalStatusBadge status="completed" />
                )}
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {recorded?.suite ? `${recorded.suite} run` : "Suite run"}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {status}
                    {finishedAt != null
                      ? ` · ${formatDurationMs(durationMs)}`
                      : recorded?.payload.kind === "eval-terminal" &&
                          recorded.payload.durationMs != null
                        ? ` · ${formatDurationMs(recorded.payload.durationMs)}`
                        : ""}
                  </p>
                </div>
              </div>
              {recorded?.payload.kind && (
                <Badge variant="outline" className="font-mono text-[11px]">
                  {recorded.payload.kind}
                </Badge>
              )}
            </div>

            {metricPills.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/40 bg-background/60 px-3 py-1.5 font-mono text-xs">
                {metricPills.map((pill, i) => (
                  <div key={pill.label} className="flex items-center gap-1">
                    <span className="text-muted-foreground">{pill.label}:</span>
                    <PillValue $highlight={pill.highlight}>
                      {pill.value}
                    </PillValue>
                    {i < metricPills.length - 1 && (
                      <span className="ml-1 text-border">·</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {(modelTags.length > 0 || scope) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                {modelTags.map((tag) => (
                  <span key={tag} className="text-foreground/80">
                    {tag}
                  </span>
                ))}
                {scope && <span>{scope}</span>}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {recorded && (
        <div className="flex flex-col gap-2">
          <MetaLabel as="h2">Metrics</MetaLabel>
          <MetricsSection run={recorded} />
        </div>
      )}
      {!recorded && status === "running" && (
        <InlineEmpty>
          Metrics persist when the suite finishes — progress above tracks the
          score journal.
        </InlineEmpty>
      )}
    </div>
  );
};

type JobTabProps = {
  live: EvalRunnerSnapshot | null | undefined;
  recorded: EvalRunDto | null;
};

const JobTab = ({ live, recorded }: JobTabProps) => {
  const persistedTail =
    !live && recorded?.payload.kind === "eval-terminal"
      ? recorded.payload.logTail
      : null;
  return (
    <div className="flex flex-col gap-4">
      <MetaLabel as="h2">Logs</MetaLabel>
      {live && (
        <EvalLogPanel
          lines={live.logLines}
          shimmerEmpty={live.status === "running"}
        />
      )}
      {persistedTail && (
        <EvalLogPanel
          lines={persistedTail}
          emptyHint="No log tail was persisted for this run."
        />
      )}
      {!live && recorded && <PayloadSummary run={recorded} />}
      {!live && !recorded && (
        <InlineEmpty>No log output available.</InlineEmpty>
      )}
      {live && recorded && (
        <>
          <Separator />
          <div className="flex flex-col gap-2">
            <MetaLabel as="h3">Recorded payload</MetaLabel>
            <PayloadSummary run={recorded} />
          </div>
        </>
      )}
    </div>
  );
};

type DetailBodyProps = {
  tab: EvalDetailTab;
  status: DetailStatus;
  durationMs: number | null;
  finishedAt: number | null;
  live: EvalRunnerSnapshot | null | undefined;
  recorded: EvalRunDto | null;
  peers: EvalRunDto[];
  comparison: EvalRunDetailPageProps["comparison"];
  search: EvalDetailSearch;
  onSearchChange: (next: EvalDetailSearch) => void;
  cancelPending: boolean;
};

function DetailBody({
  tab,
  status,
  durationMs,
  finishedAt,
  live,
  recorded,
  peers,
  comparison,
  search,
  onSearchChange,
  cancelPending,
}: DetailBodyProps) {
  switch (tab) {
    case "summary":
      return (
        <SummaryTab
          status={status}
          durationMs={durationMs}
          finishedAt={finishedAt}
          recorded={recorded}
          scoredCount={live?.scoredCount ?? null}
          plannedTotal={live?.plannedTotal ?? null}
          cancelPending={cancelPending}
        />
      );
    case "logs":
      return <JobTab live={live} recorded={recorded} />;
    case "annotations":
      return (
        <div className="flex flex-col gap-4">
          <MetaLabel as="h2">Notes</MetaLabel>
          <AnnotationsPanel
            recorded={recorded}
            live={live}
            comparison={comparison}
          />
        </div>
      );
  }
  return !recorded ? (
    <InlineEmpty>Compare is available after the run is recorded.</InlineEmpty>
  ) : (
    <CompareTab
      recorded={recorded}
      peers={peers}
      search={search}
      comparison={comparison}
      onSearchChange={onSearchChange}
    />
  );
}

type EvalReviewPromptInput = {
  suite: string;
  candidateId: string;
  baselineId: string | null;
};

function buildEvalReviewPrompt(input: EvalReviewPromptInput): string {
  const baselineLine = input.baselineId
    ? `Compare against baseline \`${input.baselineId}\` via eval_compare_runs.`
    : "Use eval_list_runs to pick a prior same-suite baseline, then eval_compare_runs.";
  return [
    `Review eval run \`${input.candidateId}\` (suite ${input.suite}).`,
    baselineLine,
    "Check apples-to-apples mismatches, then give ranked lever hypotheses.",
  ].join(" ");
}

function useReviewEvalWithAgent(
  workspaceId: string,
  suite: string,
  runId: string,
  baselineId: string | null,
) {
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const openReview = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const conv = await createConversation({
        data: {
          workspaceId,
          agentMode: "eval-reviewer",
          title: `Eval review · ${suite}`,
        },
      });
      await navigate({
        to: "/w/$workspaceId/chat",
        params: { workspaceId },
        search: {
          conversation: conv.id,
          prompt: buildEvalReviewPrompt({
            suite,
            candidateId: runId,
            baselineId,
          }),
        },
      });
    } catch (err) {
      toast.error("Failed to open eval reviewer", {
        description: err instanceof Error ? err.message : String(err),
      });
      setOpening(false);
    }
  };
  return { opening, openReview };
}

type DetailChromeProps = {
  workspaceId: string;
  suite: string;
  targetEnv: string;
  status: DetailStatus;
  durationMs: number | null;
  startedAt: number | null;
  recorded: EvalRunDto | null;
  scoredCount: number | null;
  plannedTotal: number | null;
  provenanceRunId: string | null;
  runId: string;
  baselineId: string | null;
  onCancel: () => void;
  cancelPending: boolean;
};

type DetailChromeActionsProps = {
  status: DetailStatus;
  opening: boolean;
  onOpenReview: () => void;
  onCancel: () => void;
  cancelPending: boolean;
};

const DetailChromeActions = ({
  status,
  opening,
  onOpenReview,
  onCancel,
  cancelPending,
}: DetailChromeActionsProps) => (
  <div className="flex flex-wrap items-center gap-2">
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={opening}
      onClick={onOpenReview}
    >
      {opening ? (
        <RenkonSpinner data-icon="inline-start" />
      ) : (
        <MessageSquarePlus data-icon="inline-start" aria-hidden />
      )}
      {opening ? (
        <span className="shimmer">Opening…</span>
      ) : (
        "Review with agent"
      )}
    </Button>
    {status === "running" && (
      <Button
        type="button"
        size="sm"
        variant="destructive"
        disabled={cancelPending}
        onClick={onCancel}
      >
        {cancelPending ? (
          <RenkonSpinner data-icon="inline-start" />
        ) : (
          <Ban data-icon="inline-start" aria-hidden />
        )}
        {cancelPending ? <span className="shimmer">Canceling…</span> : "Cancel"}
      </Button>
    )}
  </div>
);

type DetailChromeMetaProps = {
  status: DetailStatus;
  durationMs: number | null;
  startedIso: string | null;
  recorded: EvalRunDto | null;
  scoredCount: number | null;
  plannedTotal: number | null;
  provenanceRunId: string | null;
  cancelPending: boolean;
};

function DetailChromeMeta({
  status,
  durationMs,
  startedIso,
  recorded,
  scoredCount,
  plannedTotal,
  provenanceRunId,
  cancelPending,
}: DetailChromeMetaProps) {
  const viewer = useViewer();
  const modelTags = recorded ? getEvalRunModelTags(recorded.payload) : [];
  const scope = recorded ? getEvalRunScope(recorded.payload) : null;
  const progressLine =
    status === "running" && durationMs != null
      ? formatEvalProgressLine({
          elapsedMs: durationMs,
          scoredCount,
          plannedTotal,
          canceling: cancelPending,
          compact: true,
        })
      : null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>
        Started from dashboard
        {startedIso != null && (
          <>
            {" · "}
            <span
              title={absoluteLong(startedIso, viewer)}
              suppressHydrationWarning
            >
              {relativeShort(startedIso, viewer)}
            </span>
          </>
        )}
      </span>
      <span>Duration {formatDurationMs(durationMs)}</span>
      {progressLine && (
        <TextShimmerLoader
          size="sm"
          className="font-mono text-[11px]"
          text={progressLine}
        />
      )}
      {provenanceRunId && (
        <span className="font-mono text-[11px]" title="Resume with --resume">
          run {provenanceRunId}
        </span>
      )}
      {recorded?.gitSha && <IdChip>{recorded.gitSha.slice(0, 7)}</IdChip>}
      {recorded?.payload.dbEndpoint && (
        <span className="font-mono text-[11px]">
          {formatDbEndpoint(recorded.payload.dbEndpoint)}
        </span>
      )}
      {modelTags.map((tag) => (
        <span key={tag} className="font-mono text-[11px] text-foreground/80">
          {tag}
        </span>
      ))}
      {scope && <span className="font-mono text-[11px]">{scope}</span>}
      {recorded?.workspaceTag && <span>{recorded.workspaceTag}</span>}
      {recorded && runHasTargetEnvMismatch(recorded) && (
        <Badge variant="destructive" className="font-mono text-[11px]">
          label≠host
        </Badge>
      )}
    </div>
  );
}

function DetailChrome({
  workspaceId,
  suite,
  targetEnv,
  status,
  durationMs,
  startedAt,
  recorded,
  scoredCount,
  plannedTotal,
  provenanceRunId,
  runId,
  baselineId,
  onCancel,
  cancelPending,
}: DetailChromeProps) {
  const startedIso =
    startedAt != null ? new Date(startedAt).toISOString() : null;
  const { opening, openReview } = useReviewEvalWithAgent(
    workspaceId,
    suite,
    runId,
    baselineId,
  );
  return (
    <section className="flex flex-col gap-3">
      <Button
        variant="link"
        size="sm"
        nativeButton={false}
        className="h-auto self-start p-0 text-muted-foreground"
        render={
          <Link to="/w/$workspaceId/evals" params={{ workspaceId }}>
            ← Evals
          </Link>
        }
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl font-medium tracking-tight">
              {suite}
            </h1>
            {status !== "unknown" && <EvalStatusBadge status={status} />}
          </div>
          <p className="text-sm text-muted-foreground">targetEnv {targetEnv}</p>
        </div>
        <DetailChromeActions
          status={status}
          opening={opening}
          onOpenReview={() => void openReview()}
          onCancel={onCancel}
          cancelPending={cancelPending}
        />
      </div>
      <DetailChromeMeta
        status={status}
        durationMs={durationMs}
        startedIso={startedIso}
        recorded={recorded}
        scoredCount={scoredCount}
        plannedTotal={plannedTotal}
        provenanceRunId={provenanceRunId}
        cancelPending={cancelPending}
      />
    </section>
  );
}

function computeDurationMs(
  startedAt: number | null,
  finishedAt: number | null,
  status: DetailStatus,
): number | null {
  if (startedAt == null) return null;
  const end = finishedAt ?? (status === "running" ? Date.now() : startedAt);
  return end - startedAt;
}

type EvalDetailDurationInput = {
  live: EvalRunnerSnapshot | null | undefined;
  recorded: EvalRunDto | null;
  status: DetailStatus;
  startedAt: number | null;
  finishedAt: number | null;
};

function useEvalDetailDurationMs(
  input: EvalDetailDurationInput,
): number | null {
  const isLiveRunning = input.status === "running" && input.startedAt != null;
  const liveElapsedMs = useElapsedMs(input.startedAt ?? 0, isLiveRunning);
  if (!input.live && input.recorded?.payload.kind === "eval-terminal") {
    return input.recorded.payload.durationMs;
  }
  if (isLiveRunning) return liveElapsedMs;
  return computeDurationMs(input.startedAt, input.finishedAt, input.status);
}

type EvalRunNotFoundProps = {
  workspaceId: string;
  runId: string;
};

const EvalRunNotFound = ({ workspaceId, runId }: EvalRunNotFoundProps) => (
  <div className="flex flex-col gap-4">
    <Button
      variant="link"
      size="sm"
      nativeButton={false}
      className="h-auto self-start p-0 text-muted-foreground"
      render={
        <Link to="/w/$workspaceId/evals" params={{ workspaceId }}>
          ← Evals
        </Link>
      }
    />
    <InlineEmpty>
      Run <IdChip>{runId}</IdChip> not found — it may have expired from the live
      ring or never persisted.
    </InlineEmpty>
  </div>
);

/** Running/failed/canceled → Logs. Succeeded → Summary. ?tab= sticky. */
const resolveDetailTab = (
  status: DetailStatus,
  searchTab: EvalRunDetailPageProps["search"]["tab"],
): NonNullable<EvalRunDetailPageProps["search"]["tab"]> => {
  if (searchTab) return searchTab;
  return status === "running" || status === "failed" || status === "canceled"
    ? "logs"
    : "summary";
};

const liveJournalFields = (live: EvalRunnerSnapshot | null | undefined) => ({
  scoredCount: live?.scoredCount ?? null,
  plannedTotal: live?.plannedTotal ?? null,
});

export function EvalRunDetailPage(props: EvalRunDetailPageProps) {
  const live = useEvalRunProgress(props.runId, true).data;
  useRefreshEvalHistoryOnTerminal(live);
  return !props.recorded && !live ? (
    <EvalRunNotFound workspaceId={props.workspaceId} runId={props.runId} />
  ) : (
    <EvalRunDetailLoaded {...props} live={live} />
  );
}

type EvalRunDetailLoadedProps = EvalRunDetailPageProps & {
  live: EvalRunnerSnapshot | null | undefined;
};

function EvalRunDetailLoaded({
  workspaceId,
  runId,
  recorded,
  peers,
  comparison,
  search,
  onSearchChange,
  live,
}: EvalRunDetailLoadedProps) {
  const cancelMutation = useCancelEvalRun(runId);
  const status = resolveStatus(live, recorded);
  const tab = resolveDetailTab(status, search.tab);
  const startedAt =
    live?.startedAt ?? (recorded ? Date.parse(recorded.createdAt) : null);
  const finishedAt = live?.finishedAt ?? null;
  const durationMs = useEvalDetailDurationMs({
    live,
    recorded,
    status,
    startedAt,
    finishedAt,
  });
  const journal = liveJournalFields(live);
  const cancelPending = cancelMutation.isPending;
  return (
    <div className="flex flex-col gap-8">
      <DetailChrome
        workspaceId={workspaceId}
        suite={live?.suite ?? recorded?.suite ?? "eval"}
        targetEnv={live?.targetEnv ?? recorded?.targetEnv ?? "—"}
        status={status}
        durationMs={durationMs}
        startedAt={startedAt}
        recorded={recorded}
        {...journal}
        provenanceRunId={live?.provenanceRunId ?? recorded?.runId ?? null}
        runId={runId}
        baselineId={search.baseline ?? null}
        onCancel={() => cancelMutation.mutate()}
        cancelPending={cancelPending}
      />
      <SegmentedControl
        label="Run view"
        value={tab}
        options={TAB_OPTIONS}
        showLabels
        onChange={(next) => onSearchChange({ ...search, tab: next })}
      />
      <DetailBody
        tab={tab}
        status={status}
        durationMs={durationMs}
        finishedAt={finishedAt}
        live={live}
        recorded={recorded}
        peers={peers}
        comparison={comparison}
        search={search}
        onSearchChange={onSearchChange}
        cancelPending={cancelPending}
      />
    </div>
  );
}
