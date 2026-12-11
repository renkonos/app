import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import { toast } from "sonner";
import { fetchServerList } from "~/server/response";
import {
  type ActiveExtractionInfo,
  type CancelExtractionResult,
  cancelExtraction,
  type ExtractArtifactGraphResult,
  type ExtractionRunState,
  extractArtifactGraph,
  getExtractionProgress,
  listActiveExtractions,
} from "~/server/services";

type ExtractArtifactMutationVars = {
  force: boolean;
};

/**
 * Single source of truth for the dashboard's graph-extraction UI: any
 * surface that needs to read progress, kick off extraction, or cancel
 * an in-flight run goes through these hooks. The per-artifact panel
 * and the app-wide floating shelf both consume the same query keys, so
 * a status transition in one place propagates to the other for free
 * via the React Query cache.
 */

const ACTIVE_POLL_FAST_MS = 750;
const ACTIVE_POLL_SLOW_MS = 5_000;

export const extractionQueryKeys = {
  /**
   * Per-artifact run state. Polled at fast cadence while running,
   * disabled otherwise — chunk counts only change inside a run.
   */
  progress: (workspaceId: string, artifactId: string) =>
    ["artifact-extraction-progress", workspaceId, artifactId] as const,
  /**
   * Global list of in-flight runs across artifacts. Polled fast when
   * at least one run is active, slow otherwise, so the floating shelf
   * detects new runs reasonably quickly without burning RPCs idle.
   */
  active: () => ["active-extractions"] as const,
  /**
   * Re-invalidated when a run reaches terminal state — entity /
   * relation counts may have grown.
   */
  artifactStats: (workspaceId: string, artifactId: string) =>
    ["artifact-stats", workspaceId, artifactId] as const,
} as const;

/**
 * Polls the per-artifact run state. Drops the polling interval to
 * `false` whenever the runner reports anything other than `running`,
 * so an idle artifact's progress card doesn't burn RPCs forever.
 *
 * Side effects:
 *  - On every transition out of `"running"` the artifact stats query
 *    is invalidated so entity / relation counts reflect what the run
 *    persisted.
 */
export function useArtifactExtractionProgress(
  workspaceId: string,
  artifactId: string,
): UseQueryResult<ExtractionRunState> {
  const qc = useQueryClient();
  const queryKey = extractionQueryKeys.progress(workspaceId, artifactId);
  const statsKey = extractionQueryKeys.artifactStats(workspaceId, artifactId);

  const query = useQuery<ExtractionRunState>({
    queryKey,
    queryFn: () => getExtractionProgress({ data: { workspaceId, artifactId } }),
    refetchOnWindowFocus: false,
    refetchInterval: (q) =>
      q.state.data?.status === "running" ? ACTIVE_POLL_FAST_MS : false,
  });

  const lastStatusRef = React.useRef<ExtractionRunState["status"] | null>(null);
  React.useEffect(() => {
    const current = query.data?.status ?? null;
    if (lastStatusRef.current === "running" && current !== "running") {
      qc.invalidateQueries({ queryKey: statsKey });
      qc.invalidateQueries({ queryKey: extractionQueryKeys.active() });
    }
    lastStatusRef.current = current;
  }, [query.data?.status, qc, statsKey]);

  return query;
}

export type StartExtractionMutation = UseMutationResult<
  ExtractArtifactGraphResult,
  Error,
  { force: boolean }
>;

/**
 * Mutation wrapper for kicking off (or resuming) extraction. `force`
 * resets `extraction_status` server-side so progress counters start
 * at zero; non-force picks up exactly where a prior cancel landed.
 */
export function useStartExtraction(
  workspaceId: string,
  artifactId: string,
): StartExtractionMutation {
  const qc = useQueryClient();
  const progressKey = extractionQueryKeys.progress(workspaceId, artifactId);
  return useMutation({
    mutationFn: ({ force }: ExtractArtifactMutationVars) =>
      extractArtifactGraph({ data: { workspaceId, artifactId, force } }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: progressKey });
      qc.invalidateQueries({ queryKey: extractionQueryKeys.active() });
      if (result.ok === false) {
        toast.error("Couldn't start extraction", {
          description: result.error,
        });
      }
    },
    onError: (err) => {
      // Kickoff can fail client-side (network/proxy) even when the server
      // accepted the run. Refresh progress so UI can reconcile to actual state.
      qc.invalidateQueries({ queryKey: progressKey });
      qc.invalidateQueries({ queryKey: extractionQueryKeys.active() });
      toast.error("Couldn't confirm extraction kickoff", {
        description: `${err.message}. Checking background status...`,
      });
    },
  });
}

export type CancelExtractionMutation = UseMutationResult<
  CancelExtractionResult,
  Error,
  void
>;

/**
 * Mutation wrapper for canceling an in-flight run. Server-side this
 * fires the run's AbortController; in-flight LLM calls finish (no
 * mid-call abort) and workers exit at next top-of-loop. The UI shows
 * a transient "Pausing…" state — `progressQuery.data.canceling` —
 * until the run's status flips to `"canceled"`.
 */
export function useCancelExtraction(
  workspaceId: string,
  artifactId: string,
): CancelExtractionMutation {
  const qc = useQueryClient();
  const progressKey = extractionQueryKeys.progress(workspaceId, artifactId);
  return useMutation({
    mutationFn: () => cancelExtraction({ data: { workspaceId, artifactId } }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: progressKey });
      qc.invalidateQueries({ queryKey: extractionQueryKeys.active() });
      if (result.ok === false) {
        toast.error("Couldn't cancel extraction", {
          description: result.error,
        });
      }
    },
    onError: (err) => {
      toast.error("Couldn't cancel extraction", { description: err.message });
    },
  });
}

/**
 * Bundles the three per-artifact extraction concerns (progress query,
 * start mutation, cancel mutation) into a single hook so the panel
 * doesn't need to coordinate them itself. Derived booleans
 * (`isRunning`, `isCanceling`) live here too — same logic the toast
 * shelf would reproduce otherwise.
 */
export function useArtifactExtraction(workspaceId: string, artifactId: string) {
  const progressQuery = useArtifactExtractionProgress(workspaceId, artifactId);
  const startMutation = useStartExtraction(workspaceId, artifactId);
  const cancelMutation = useCancelExtraction(workspaceId, artifactId);

  const run = progressQuery.data;
  const isRunning = run?.status === "running";
  const isCanceling = run?.status === "running" && run.canceling === true;

  return {
    run,
    isRunning,
    isCanceling,
    isStarting: startMutation.isPending,
    isCancelPending: cancelMutation.isPending,
    progressQuery,
    start: (force: boolean) => startMutation.mutate({ force }),
    cancel: () => cancelMutation.mutate(),
    startMutation,
    cancelMutation,
  } as const;
}

/**
 * Polls the global active-runs list for the floating shelf. Cadence
 * adapts: fast (sub-second) when at least one run is in flight so
 * progress feels live, slow (several seconds) when idle so the
 * dashboard doesn't fire RPCs into the void on every page render.
 */
export const useActiveExtractions = (): UseQueryResult<
  ActiveExtractionInfo[]
> =>
  useQuery<ActiveExtractionInfo[]>({
    queryKey: extractionQueryKeys.active(),
    queryFn: () => fetchServerList(() => listActiveExtractions()),
    refetchOnWindowFocus: false,
    refetchInterval: (q) =>
      (q.state.data?.length ?? 0) > 0
        ? ACTIVE_POLL_FAST_MS
        : ACTIVE_POLL_SLOW_MS,
  });
