import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import * as React from "react";
import { toast } from "sonner";
import {
  cancelEvalRun,
  type EvalRunnerSnapshot,
  getEvalRunProgress,
  previewEvalTargetEnvWarnings,
  type StartEvalOutcome,
  startEvalRun,
} from "~/server/services";

const ACTIVE_POLL_MS = 750;

export const evalRunQueryKeys = {
  progress: (id: string | undefined) =>
    ["eval-run-progress", id ?? "latest"] as const,
  warnings: (targetEnv: string) =>
    ["eval-target-env-warnings", targetEnv] as const,
} as const;

export type StartEvalVars = {
  suite: "hotpot" | "hotpot-answers" | "longmemeval";
  targetEnv: "dev" | "prod";
  embeddingProvider: "ollama" | "openrouter";
  embeddingModel?: string;
  extractionProvider: "ollama" | "openrouter";
  extractionModel?: string;
  answerModel?: string;
  judgeModel?: string;
  concurrency: number;
  forceTargetEnv: boolean;
  confirmProd: boolean;
  longmemevalVariant?: "oracle" | "s" | "m";
  longmemevalArm?: "asOf" | "no-asOf";
};

export const useEvalRunProgress = (
  runId: string | undefined,
  enabled: boolean,
): UseQueryResult<EvalRunnerSnapshot | null> =>
  useQuery({
    queryKey: evalRunQueryKeys.progress(runId),
    queryFn: () => getEvalRunProgress({ data: runId ? { id: runId } : {} }),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.status === "running" ? ACTIVE_POLL_MS : false,
  });

export const useEvalTargetEnvWarnings = (targetEnv: "dev" | "prod") =>
  useQuery({
    queryKey: evalRunQueryKeys.warnings(targetEnv),
    queryFn: () => previewEvalTargetEnvWarnings({ data: { targetEnv } }),
  });

export function useStartEvalRun(): UseMutationResult<
  StartEvalOutcome,
  Error,
  StartEvalVars
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: StartEvalVars) => startEvalRun({ data: vars }),
    onSuccess: (result) => {
      if (result.kind === "started" || result.kind === "already-running") {
        qc.setQueryData(evalRunQueryKeys.progress(result.run.id), result.run);
        qc.invalidateQueries({
          queryKey: evalRunQueryKeys.progress(result.run.id),
        });
        if (result.kind === "already-running") {
          toast.message("An eval is already running", {
            description: result.run.suite,
          });
        }
        return;
      }
      toast.error("Couldn't start eval", { description: result.error });
    },
    onError: (err) => {
      toast.error("Couldn't start eval", { description: err.message });
    },
  });
}

export function useCancelEvalRun(runId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => cancelEvalRun({ data: runId ? { id: runId } : {} }),
    onSuccess: (result) => {
      if (result.kind === "canceled") {
        qc.setQueryData(evalRunQueryKeys.progress(result.run.id), result.run);
      }
      qc.invalidateQueries({ queryKey: ["eval-run-progress"] });
    },
    onError: (err) => {
      toast.error("Couldn't cancel eval", { description: err.message });
    },
  });
}

/**
 * After a successful terminal run, invalidate the route loader so history
 * picks up the newly recorded row.
 */
export function useRefreshEvalHistoryOnTerminal(
  run: EvalRunnerSnapshot | null | undefined,
): void {
  const router = useRouter();
  const prevStatus = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!run) return;
    const prev = prevStatus.current;
    prevStatus.current = run.status;
    if (
      prev === "running" &&
      (run.status === "succeeded" || run.status === "failed")
    ) {
      void router.invalidate();
      if (run.status === "succeeded") {
        toast.success("Eval finished", {
          description: `${run.suite} — history refreshed`,
        });
      } else {
        toast.error("Eval failed", {
          description: run.errorMessage ?? run.suite,
        });
      }
    }
  }, [run, router]);
}
