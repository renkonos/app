import { formatDbEndpoint, targetEnvMismatched } from "@renkonos/core";
import { absoluteLong, relativeShort } from "~/lib/dates";
import type { EvalRunDto } from "~/server/services";
import type { EvalDisplayStatus } from "./eval-status-badge";

export const formatWhen = (iso: string): string =>
  iso.slice(0, 16).replace("T", " ");

/** Relative time for list/detail chrome; pair with `absoluteLong` as title. */
export const relativeWhen = (iso: string): string => relativeShort(iso);

export const absoluteWhen = (iso: string): string => absoluteLong(iso);

export function formatRunLine(run: EvalRunDto): string {
  const sha = run.gitSha?.slice(0, 7) ?? "no-sha";
  const tag = run.workspaceTag ? ` · ${run.workspaceTag}` : "";
  const endpoint = run.payload.dbEndpoint;
  const where = endpoint ? ` · ${formatDbEndpoint(endpoint)}` : "";
  const outcome =
    run.payload.kind === "eval-terminal" ? ` · ${run.payload.outcome}` : "";
  return `${run.suite} · ${run.targetEnv}${outcome} · ${formatWhen(run.createdAt)} · ${sha}${tag}${where}`;
}

export function runHasTargetEnvMismatch(run: EvalRunDto): boolean {
  const endpoint = run.payload.dbEndpoint;
  return endpoint != null && targetEnvMismatched(run.targetEnv, endpoint);
}

/** Status chip for a persisted row — terminal outcomes keep failed/canceled. */
export const recordedEvalStatus = (run: EvalRunDto): EvalDisplayStatus =>
  run.payload.kind === "eval-terminal" ? run.payload.outcome : "completed";

export const isComparableEvalPayload = (run: EvalRunDto): boolean =>
  run.payload.kind !== "eval-terminal";

export const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;

/** Short instrument labels for eval metric keys (tables / compare). */
const EVAL_METRIC_LABELS: Record<string, string> = {
  recallAt2: "R@2",
  recallAt5: "R@5",
  recallAt10: "R@10",
  ndcgAt10: "nDCG@10",
  mrr: "MRR",
  map: "MAP",
  em: "EM",
  f1: "F1",
  judgeCorrectness: "Judge",
  faithfulness: "Faithful",
};

export const formatEvalMetricLabel = (metric: string): string =>
  EVAL_METRIC_LABELS[metric] ?? metric;

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

export type EvalMetricPill = {
  label: string;
  value: string;
  highlight?: boolean;
};

export function getEvalRunMetricPills(
  payload: EvalRunDto["payload"],
): EvalMetricPill[] {
  switch (payload.kind) {
    case "hotpot-per-arm": {
      const scoredArms = payload.arms.filter((a) => a.status === "scored");
      if (scoredArms.length === 0) return [];
      const primary =
        scoredArms.find((a) => a.arm === "hybrid") ?? scoredArms[0];
      return [
        {
          label: `${primary.arm} R@2`,
          value: pct(primary.aggregate.recallAt2),
          highlight: true,
        },
        { label: "R@5", value: pct(primary.aggregate.recallAt5) },
        { label: "MRR", value: primary.aggregate.mrr.toFixed(2) },
        { label: "arms", value: String(payload.arms.length) },
      ];
    }
    case "hotpot-answers": {
      const pills: EvalMetricPill[] = [
        { label: "EM", value: pct(payload.aggregate.em), highlight: true },
        { label: "F1", value: pct(payload.aggregate.f1), highlight: true },
      ];
      if (payload.aggregate.judgeCorrectness !== undefined) {
        pills.push({
          label: "Judge",
          value: pct(payload.aggregate.judgeCorrectness),
        });
      }
      return pills;
    }
    case "longmemeval": {
      const pills: EvalMetricPill[] = [
        { label: "variant", value: payload.variant },
      ];
      const primaryArm = payload.arms[0];
      if (primaryArm) {
        pills.push({
          label: `${primaryArm.arm} EM`,
          value: pct(primaryArm.aggregate.em),
          highlight: true,
        });
        pills.push({
          label: "F1",
          value: pct(primaryArm.aggregate.f1),
        });
      }
      return pills;
    }
    case "eval-terminal": {
      return [
        { label: "outcome", value: payload.outcome, highlight: true },
        ...(payload.exitCode != null
          ? [{ label: "exitCode", value: String(payload.exitCode) }]
          : []),
      ];
    }
  }
}

export function getEvalRunModelTags(payload: EvalRunDto["payload"]): string[] {
  switch (payload.kind) {
    case "hotpot-per-arm": {
      const tags: string[] = [];
      if (payload.embeddingModel) tags.push(`embed: ${payload.embeddingModel}`);
      if (payload.completionModel) tags.push(`llm: ${payload.completionModel}`);
      return tags;
    }
    case "hotpot-answers": {
      const tags: string[] = [];
      if (payload.model) tags.push(`llm: ${payload.model}`);
      if (payload.judgeModel) tags.push(`judge: ${payload.judgeModel}`);
      if (payload.embeddingModel) tags.push(`embed: ${payload.embeddingModel}`);
      return tags;
    }
    case "longmemeval": {
      const tags: string[] = [];
      if (payload.model) tags.push(`llm: ${payload.model}`);
      if (payload.judgeModel) tags.push(`judge: ${payload.judgeModel}`);
      if (payload.embeddingModel) tags.push(`embed: ${payload.embeddingModel}`);
      return tags;
    }
    case "eval-terminal":
      return [];
  }
}

export function getEvalRunScope(payload: EvalRunDto["payload"]): string | null {
  switch (payload.kind) {
    case "hotpot-per-arm":
      return `${payload.corpusSize} docs · ${payload.questionsTotal} q`;
    case "hotpot-answers":
      return `${payload.questionsScored}/${payload.questionsTotal} q scored`;
    case "longmemeval":
      return `${payload.questionsTotal} q`;
    case "eval-terminal":
      return payload.errorMessage ? `Error: ${payload.errorMessage}` : null;
  }
}
