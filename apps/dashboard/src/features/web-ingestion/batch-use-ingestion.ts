import { useField, useFormContainer } from "@re-reduced/form/react";
import { useStoreValues } from "@re-reduced/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchServerValue } from "~/server/response";
import {
  type BatchIngestWebResult,
  enqueueIngestGithubRepo,
  enqueueIngestGitRepo,
  enqueueIngestWebBatch,
  type GetArtifactLinksResult,
  getArtifactLinks,
  type IngestGithubRepoResult,
  type IngestGitRepoResult,
} from "~/server/services";
import {
  type BatchFormStore,
  batchForm,
  type EnqueueResult,
} from "./batch-form-container";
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

type ApplyResultCtx = {
  form: BatchFormStore;
  qc: ReturnType<typeof useQueryClient>;
  workspaceId: string;
  onJobIdsChange?: (jobIds: string[]) => void;
};

/** Funnel both enqueue paths' results into the form + recent-jobs cache. */
function applyResult(ctx: ApplyResultCtx, result: EnqueueResult): void {
  ctx.form.actions.enqueueSettled(result);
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
  const form = useFormContainer(batchForm);
  const { results } = useStoreValues(form);
  const { value: artifactId } = useField(form, "artifactId");
  const { value: pasted } = useField(form, "pasted");
  const { value: selected } = useField(form, "selected");
  const { value: extractGraph } = useField(form, "extractGraph");
  const linksQuery = useQuery({
    queryKey: ["batchIngest", "links", workspaceId, artifactId],
    queryFn: () =>
      artifactId
        ? fetchServerValue<GetArtifactLinksResult>(
            () =>
              getArtifactLinks({
                data: { workspaceId, artifactId },
              }),
            EMPTY_LINKS,
          )
        : EMPTY_LINKS,
    enabled: Boolean(artifactId),
    staleTime: 60_000,
  });

  const urls = source === "paste" ? parseUrlLines(pasted) : [...selected];
  const readiness = useIngestionReadiness(workspaceId, extractGraph);
  const ctx: ApplyResultCtx = { form, qc, workspaceId, onJobIdsChange };

  return {
    form,
    urls,
    linksQuery,
    submit: useWebBatchSubmit(ctx, urls),
    submitRepo: useHttpRepoSubmit(ctx),
    submitGitRepo: useGitRepoSubmit(ctx),
    statuses: useBatchJobStatuses(workspaceId, results),
    readiness,
  };
}

const failHandler = (ctx: ApplyResultCtx) => (error: Error) => {
  ctx.form.actions.enqueueSettled({ ok: false, error });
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
              extractGraph: ctx.form.get("values").extractGraph,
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
              repoUrl: ctx.form.get("values").repoUrl.trim(),
              extractGraph: ctx.form.get("values").extractGraph,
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
              repoUrl: ctx.form.get("values").repoUrl.trim(),
              extractGraph: ctx.form.get("values").extractGraph,
              excludeGlobs: parseGlobLines(ctx.form.get("values").excludeGlobs),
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
                  url: ctx.form.get("values").repoUrl.trim(),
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
