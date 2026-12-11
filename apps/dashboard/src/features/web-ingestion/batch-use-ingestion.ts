import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { fetchServerValue } from "~/server/response";
import {
  type BatchIngestItemResult,
  type BatchIngestWebResult,
  enqueueIngestGithubRepo,
  enqueueIngestGitRepo,
  enqueueIngestWebBatch,
  type GetArtifactLinksResult,
  getArtifactLinks,
  type IngestGithubRepoResult,
  type IngestGitRepoResult,
} from "~/server/services";
import { parseUrlLines } from "./batch-parse-url-lines";
import { useBatchJobStatuses } from "./batch-use-job-statuses";
import type { BatchSource } from "./search-params";
import { useIngestionReadiness } from "./use-ingestion-readiness";
import { recentJobsKey } from "./use-web-ingestion-recent";

/** Splits a textarea's newline-separated glob patterns; blank -> undefined. */
function parseGlobLines(text: string): string[] | undefined {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.length > 0 ? lines : undefined;
}

const EMPTY_LINKS: GetArtifactLinksResult = { links: [] };
const EMPTY_RESPONSE: BatchIngestWebResult = {
  ok: false,
  error: {
    code: "enqueue_empty_response",
    message: "Enqueue returned no payload. Reload the page and try again.",
  },
};
const EMPTY_REPO_RESPONSE: IngestGithubRepoResult = {
  ok: false,
  error: {
    code: "enqueue_empty_response",
    message: "Enqueue returned no payload. Reload the page and try again.",
  },
};

/** Shared success shape of the URL-batch and GitHub-repo enqueue results. */
type EnqueueResult =
  | { ok: true; results: BatchIngestItemResult[] }
  | { ok: false; error: { message: string } };

type ApplyResultCtx = {
  form: ReturnType<typeof useBatchForm>;
  qc: ReturnType<typeof useQueryClient>;
  workspaceId: string;
  onJobIdsChange?: (jobIds: string[]) => void;
};

/** Funnel both enqueue paths' results into the form + recent-jobs cache. */
function applyResult(ctx: ApplyResultCtx, result: EnqueueResult): void {
  ctx.form.setResults(result.ok ? result.results : null);
  ctx.form.setValidationError(result.ok ? null : result.error.message);
  ctx.onJobIdsChange?.(
    result.ok
      ? result.results.flatMap((row) => (row.ok ? [row.jobId] : []))
      : [],
  );
  if (result.ok) {
    void ctx.qc.invalidateQueries({
      queryKey: recentJobsKey(ctx.workspaceId),
    });
  }
}

export function useBatchIngestion(
  workspaceId: string,
  source: BatchSource,
  /** Reports the enqueued job ids once per submit so the rail can dedupe them. */
  onJobIdsChange?: (jobIds: string[]) => void,
) {
  const qc = useQueryClient();
  const form = useBatchForm();
  const linksQuery = useQuery({
    queryKey: ["batchIngest", "links", workspaceId, form.artifactId],
    queryFn: () =>
      form.artifactId
        ? fetchServerValue<GetArtifactLinksResult>(
            () =>
              getArtifactLinks({
                data: { workspaceId, artifactId: form.artifactId ?? "" },
              }),
            EMPTY_LINKS,
          )
        : EMPTY_LINKS,
    enabled: Boolean(form.artifactId),
    staleTime: 60_000,
  });

  const urls =
    source === "paste" ? parseUrlLines(form.pasted) : [...form.selected];
  const readiness = useIngestionReadiness(workspaceId, form.extractGraph);
  const ctx: ApplyResultCtx = { form, qc, workspaceId, onJobIdsChange };

  return {
    form,
    urls,
    linksQuery,
    submit: useWebBatchSubmit(ctx, urls),
    submitRepo: useHttpRepoSubmit(ctx),
    submitGitRepo: useGitRepoSubmit(ctx),
    statuses: useBatchJobStatuses(workspaceId, form.results),
    readiness,
  };
}

const failHandler = (ctx: ApplyResultCtx) => (error: Error) => {
  ctx.form.setResults(null);
  ctx.form.setValidationError(error.message);
};

/** Web URL batch submit (paste / drill-down). */
function useWebBatchSubmit(ctx: ApplyResultCtx, urls: string[]) {
  return useMutation<BatchIngestWebResult, Error, void>({
    mutationFn: () =>
      fetchServerValue<BatchIngestWebResult>(
        () =>
          enqueueIngestWebBatch({
            data: {
              workspaceId: ctx.workspaceId,
              urls,
              extractGraph: ctx.form.extractGraph,
            },
          }),
        EMPTY_RESPONSE,
      ),
    onSuccess: (result) => applyResult(ctx, result),
    onError: failHandler(ctx),
  });
}

/** HTTP subpath/raw repo submit: enqueues a web job per enumerated file. */
function useHttpRepoSubmit(ctx: ApplyResultCtx) {
  return useMutation<IngestGithubRepoResult, Error, void>({
    mutationFn: () =>
      fetchServerValue<IngestGithubRepoResult>(
        () =>
          enqueueIngestGithubRepo({
            data: {
              workspaceId: ctx.workspaceId,
              repoUrl: ctx.form.repoUrl.trim(),
              extractGraph: ctx.form.extractGraph,
            },
          }),
        EMPTY_REPO_RESPONSE,
      ),
    onSuccess: (result) => applyResult(ctx, result),
    onError: failHandler(ctx),
  });
}

const EMPTY_GIT_RESPONSE: IngestGitRepoResult = {
  ok: false,
  error: {
    code: "enqueue_empty_response",
    message: "Enqueue returned no payload. Reload the page and try again.",
  },
};

/** Git-clone repo submit: queues one expander job, shown as a single row. */
function useGitRepoSubmit(ctx: ApplyResultCtx) {
  return useMutation<IngestGitRepoResult, Error, void>({
    mutationFn: () =>
      fetchServerValue<IngestGitRepoResult>(
        () =>
          enqueueIngestGitRepo({
            data: {
              workspaceId: ctx.workspaceId,
              repoUrl: ctx.form.repoUrl.trim(),
              extractGraph: ctx.form.extractGraph,
              excludeGlobs: parseGlobLines(ctx.form.excludeGlobs),
            },
          }),
        EMPTY_GIT_RESPONSE,
      ),
    onSuccess: (result) =>
      applyResult(
        ctx,
        result.ok
          ? {
              ok: true,
              results: [
                {
                  ok: true,
                  url: ctx.form.repoUrl.trim(),
                  jobId: result.jobId,
                  status: result.status,
                  deduped: false,
                },
              ],
            }
          : result,
      ),
    onError: failHandler(ctx),
  });
}

type BatchFormState = ReturnType<typeof useBatchForm>;

export type { BatchFormState };

function useBatchForm() {
  const [pasted, setPasted] = React.useState("");
  const [repoUrl, setRepoUrl] = React.useState("");
  const [artifactId, setArtifactId] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [extractGraph, setExtractGraph] = React.useState(false);
  const [excludeGlobs, setExcludeGlobs] = React.useState("");
  const [results, setResults] = React.useState<BatchIngestItemResult[] | null>(
    null,
  );
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );

  const toggleSelected = React.useCallback((url: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  }, []);

  return {
    pasted,
    setPasted,
    repoUrl,
    setRepoUrl,
    artifactId,
    setArtifactId,
    selected,
    setSelected,
    toggleSelected,
    extractGraph,
    setExtractGraph,
    excludeGlobs,
    setExcludeGlobs,
    results,
    setResults,
    validationError,
    setValidationError,
  };
}
