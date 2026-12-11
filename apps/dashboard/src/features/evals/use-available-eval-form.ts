import { preflightLongmemevalLaunch } from "@renkonos/core";
import { useStore } from "@tanstack/react-form";
import { useEffect, useRef, useState } from "react";
import {
  type EvalRunFormValues,
  longmemevalArmFromMode,
} from "./eval-run-form-schema";
import {
  type StartEvalVars,
  useCancelEvalRun,
  useEvalRunProgress,
  useEvalTargetEnvWarnings,
  useRefreshEvalHistoryOnTerminal,
  useStartEvalRun,
} from "./use-eval-run";
import { useEvalRunForm } from "./use-eval-run-form";

const toStartVars = (
  values: EvalRunFormValues,
  confirmProd: boolean,
): StartEvalVars => {
  const arm = longmemevalArmFromMode(values.longmemevalMode);
  return {
    suite: values.suite,
    targetEnv: values.targetEnv,
    embeddingProvider: values.embeddingProvider,
    embeddingModel: values.embeddingModel,
    extractionProvider: values.extractionProvider,
    extractionModel: values.extractionModel,
    answerModel: values.answerModel,
    judgeModel: values.judgeModel,
    concurrency: values.concurrency,
    forceTargetEnv: values.forceTargetEnv,
    confirmProd,
    ...(values.suite === "longmemeval"
      ? {
          longmemevalVariant: values.longmemevalVariant,
          ...(arm ? { longmemevalArm: arm } : {}),
        }
      : {}),
  };
};

export function useAvailableEvalForm(onStarted?: (runId: string) => void) {
  const confirmProdRef = useRef(false);
  const [runId, setRunId] = useState<string | undefined>();
  const [prodConfirmOpen, setProdConfirmOpen] = useState(false);
  const startMutation = useStartEvalRun();

  const form = useEvalRunForm(async (values) => {
    const result = await startMutation.mutateAsync(
      toStartVars(values, confirmProdRef.current),
    );
    if (result.kind === "started" || result.kind === "already-running") {
      setRunId(result.run.id);
      onStarted?.(result.run.id);
    }
  });

  const targetEnv = useStore(form.store, (s) => s.values.targetEnv);
  const forceTargetEnv = useStore(form.store, (s) => s.values.forceTargetEnv);
  const suite = useStore(form.store, (s) => s.values.suite);
  const longmemevalVariant = useStore(
    form.store,
    (s) => s.values.longmemevalVariant,
  );
  const longmemevalMode = useStore(form.store, (s) => s.values.longmemevalMode);
  const warnings = useEvalTargetEnvWarnings(targetEnv).data ?? [];
  const longmemevalGate =
    suite === "longmemeval"
      ? preflightLongmemevalLaunch({
          variant: longmemevalVariant,
          arm: longmemevalArmFromMode(longmemevalMode),
        })
      : null;
  const run = useEvalRunProgress(runId, true).data;
  const cancelMutation = useCancelEvalRun(run?.id ?? runId);
  useRefreshEvalHistoryOnTerminal(run);

  useEffect(() => {
    if (run?.status === "running" && run.id !== runId) setRunId(run.id);
  }, [run, runId]);

  return {
    form,
    targetEnv,
    forceTargetEnv,
    warnings,
    hasMismatch: warnings.length > 0,
    longmemevalGate,
    longmemevalBlocked: longmemevalGate != null && !longmemevalGate.ok,
    run,
    isRunning: run?.status === "running",
    isStarting: startMutation.isPending,
    isCancelPending: cancelMutation.isPending,
    prodConfirmOpen,
    setProdConfirmOpen,
    submit: (confirmProd: boolean) => {
      confirmProdRef.current = confirmProd;
      void form.handleSubmit();
    },
    cancel: () => cancelMutation.mutate(),
  };
}
