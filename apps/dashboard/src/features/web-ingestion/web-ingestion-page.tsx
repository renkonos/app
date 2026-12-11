import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { EnumToggleGroup } from "~/components/enum-toggle-group";
import { PageHeader } from "~/layout/page-header";
import { BatchIngestionPanel } from "./batch-ingestion-panel";
import { IngestionForm } from "./ingestion-form";
import { ParametersCard } from "./parameters-card";
import { RecentWebArtifactsCard } from "./recent-artifacts-card";
import { RecentIngestionJobsCard } from "./recent-ingestion-jobs-card";
import type {
  BatchSource,
  IngestionMode,
  WebIngestionSearch,
} from "./search-params";
import { UploadPanel } from "./upload-panel";
import { useIngestionPageSession } from "./use-ingestion-page-session";
import { useWebIngestionPage } from "./use-web-ingestion-page";
import { WebIngestionRunPanel } from "./web-ingestion-run-panel";

type WebIngestionPageProps = {
  workspaceId: string;
  search: WebIngestionSearch;
};

export function WebIngestionPage({
  workspaceId,
  search,
}: WebIngestionPageProps) {
  const navigate = useNavigate({ from: "/w/$workspaceId/ingestion" });
  const page = useWebIngestionPage(workspaceId, search);

  const mode: IngestionMode = search.mode ?? "single";
  const source: BatchSource = search.bsource ?? "paste";
  const { setSessionJobIds, excludeJobIds } = useIngestionPageSession({
    mode,
    recentJobs: page.recentJobs,
    urlJobId: search.job,
    runKind: page.run.kind,
  });
  const setMode = (next: IngestionMode) =>
    navigate({
      search: (prev: WebIngestionSearch) => ({ ...prev, mode: next }),
      replace: true,
    });
  const setSource = (next: BatchSource) =>
    navigate({
      search: (prev: WebIngestionSearch) => ({ ...prev, bsource: next }),
      replace: true,
    });

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Link
          to="/w/$workspaceId/artifacts"
          params={{ workspaceId }}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Sources
        </Link>
        <PageHeader
          title="Add a source"
          description="Bring in knowledge from a URL, a batch of URLs, or an uploaded file — embedded and optionally mined for entities and relations."
        />
      </div>
      <div className="grid gap-8 lg:grid-cols-5">
        <div className="lg:col-span-3 space-y-6">
          <ModeToggle mode={mode} onModeChange={setMode} />
          {mode === "single" && (
            <SingleColumn workspaceId={workspaceId} page={page} />
          )}
          {mode === "batch" && (
            <BatchIngestionPanel
              workspaceId={workspaceId}
              artifacts={page.recent}
              source={source}
              onSourceChange={setSource}
              onJobIdsChange={setSessionJobIds}
            />
          )}
          {mode === "upload" && (
            <UploadPanel
              workspaceId={workspaceId}
              onJobIdsChange={setSessionJobIds}
            />
          )}
        </div>
        <IngestionSidebar
          workspaceId={workspaceId}
          mode={mode}
          page={page}
          excludeJobIds={excludeJobIds}
        />
      </div>
    </div>
  );
}

type ModeToggleProps = {
  mode: IngestionMode;
  onModeChange: (mode: IngestionMode) => void;
};

const MODE_OPTIONS: ReadonlyArray<{ value: IngestionMode; label: string }> = [
  { value: "single", label: "Single URL" },
  { value: "batch", label: "Batch" },
  { value: "upload", label: "Upload" },
];

function ModeToggle({ mode, onModeChange }: ModeToggleProps) {
  return (
    <EnumToggleGroup
      value={mode}
      options={MODE_OPTIONS}
      onChange={onModeChange}
      className="justify-start"
    />
  );
}

type WebIngestionPageState = ReturnType<typeof useWebIngestionPage>;

type SingleColumnProps = {
  workspaceId: string;
  page: WebIngestionPageState;
};

function SingleColumn({ workspaceId, page }: SingleColumnProps) {
  return (
    <>
      <IngestionForm workspaceId={workspaceId} onSubmit={page.handleSubmit} />
      <WebIngestionRunPanel
        run={page.run}
        visibleRunningJob={page.visibleRunningJob}
        canceling={page.canceling}
        cancelingJobId={page.cancelingJobId}
        cancel={page.cancel}
        reset={page.reset}
        onCancelJob={(jobId) => void page.handleCancelJob(jobId)}
      />
    </>
  );
}

type IngestionSidebarProps = {
  workspaceId: string;
  mode: IngestionMode;
  page: WebIngestionPageState;
  excludeJobIds: string[];
};

function IngestionSidebar({
  workspaceId,
  mode,
  page,
  excludeJobIds,
}: IngestionSidebarProps) {
  return (
    <div className="lg:col-span-2 space-y-6">
      <ParametersCard mode={mode} />
      <RecentIngestionJobsCard
        workspaceId={workspaceId}
        items={page.recentJobs}
        loading={page.recentJobsLoading}
        onCancel={(jobId) => void page.handleCancelJob(jobId)}
        cancelingJobId={page.cancelingJobId}
        excludeJobIds={excludeJobIds}
      />
      <RecentWebArtifactsCard
        items={page.recent}
        loading={page.recentLoading}
      />
    </div>
  );
}
