import { z } from "zod";
import {
  type DbEndpoint,
  DbEndpointSchema,
  formatDbEndpoint,
} from "./db-endpoint";

/**
 * Suites `bun cli eval <suite>` (packages/cli) can run. Kept here (not
 * duplicated in packages/cli) so storage/dashboard can share the same type
 * without importing the CLI.
 */
export const EvalSuiteSchema = z.enum([
  "hotpot",
  "hotpot-hybrid",
  "hotpot-answers",
  "hotpot-report",
  "hotpot-compare-embed",
  "longmemeval",
  "smoke",
  "legacy",
]);
export type EvalSuite = z.infer<typeof EvalSuiteSchema>;

/**
 * Which Postgres/Ollama stack a run actually hit. Explicit rather than
 * inferred from DATABASE_URL/port — dev's default Postgres port has
 * collided with a real prod Postgres on the same host before (see
 * scripts/doctor.ts's port-default note), so guessing from the connection
 * string is exactly the kind of false-OK this is meant to avoid.
 */
export const EvalTargetEnvSchema = z.enum(["dev", "prod"]);
export type EvalTargetEnv = z.infer<typeof EvalTargetEnvSchema>;

export const RetrievalArmSchema = z.enum([
  "lexical",
  "vector",
  "graph",
  "hybrid",
  "hybrid+rerank",
]);
export type RetrievalArm = z.infer<typeof RetrievalArmSchema>;

export const RetrievalAggregateSchema = z.object({
  recallAt2: z.number(),
  recallAt5: z.number(),
  recallAt10: z.number(),
  ndcgAt10: z.number(),
  mrr: z.number(),
  map: z.number(),
});
export type RetrievalAggregate = z.infer<typeof RetrievalAggregateSchema>;

export const ArmSummarySchema = z.object({
  arm: RetrievalArmSchema,
  status: z.enum(["scored", "skipped"]),
  reason: z.string().optional(),
  scored: z.number().int().nonnegative(),
  aggregate: RetrievalAggregateSchema,
});
export type ArmSummary = z.infer<typeof ArmSummarySchema>;

/**
 * Fusion weights in force for a run. Without these, arm metrics are
 * uninterpretable — the same corpus and models score very differently under
 * different branch weights, and a weight low enough to make a branch inert
 * makes that arm's own metrics unrelated to what it contributes to hybrid.
 */
export const FusionProvenanceSchema = z.object({
  rrfK: z.number(),
  vectorWeight: z.number(),
  lexicalWeight: z.number(),
  graphWeight: z.number(),
  graphResonance: z.boolean(),
});
export type FusionProvenance = z.infer<typeof FusionProvenanceSchema>;

/**
 * Per-arm HotPotQA retrieval breakdown — today's primary suite. Other
 * suites (longmemeval A/B, agent-persona) get their own variant added to
 * `EvalRunPayloadSchema` below; this discriminated union is meant to grow,
 * not be rewritten.
 */
export const HotpotPerArmPayloadSchema = z.object({
  kind: z.literal("hotpot-per-arm"),
  embeddingModel: z.string(),
  completionModel: z.string(),
  searchLimit: z.number().int().positive(),
  corpusSize: z.number().int().nonnegative(),
  questionsTotal: z.number().int().nonnegative(),
  questionsIngested: z.number().int().nonnegative(),
  questionsDropped: z.number().int().nonnegative(),
  rerankerConfigured: z.boolean(),
  /** Model the reranker reported; absent on rows from before it was recorded. */
  rerankerModel: z.string().optional(),
  fusion: FusionProvenanceSchema.optional(),
  notes: z.array(z.string()),
  arms: z.array(ArmSummarySchema),
  /** Credential-free DATABASE_URL fingerprint at record time. */
  dbEndpoint: DbEndpointSchema.optional(),
});
export type HotpotPerArmPayload = z.infer<typeof HotpotPerArmPayloadSchema>;

export const AnswerAggregateSchema = z.object({
  em: z.number(),
  f1: z.number(),
  /** Mean LLM-judge verdict — secondary to EM/F1 for HotPot. */
  judgeCorrectness: z.number(),
  /** Mean faithfulness verdict — HotPot only; omitted for LongMemEval. */
  faithfulness: z.number().optional(),
});
export type AnswerAggregate = z.infer<typeof AnswerAggregateSchema>;

export const HotpotAnswersPayloadSchema = z.object({
  kind: z.literal("hotpot-answers"),
  embeddingModel: z.string(),
  model: z.string(),
  judgeModel: z.string(),
  seed: z.number().int(),
  contextTopK: z.number().int().positive(),
  questionsTotal: z.number().int().nonnegative(),
  questionsScored: z.number().int().nonnegative(),
  questionsDropped: z.number().int().nonnegative(),
  aggregate: AnswerAggregateSchema,
  dbEndpoint: DbEndpointSchema.optional(),
});
export type HotpotAnswersPayload = z.infer<typeof HotpotAnswersPayloadSchema>;

export const LongmemevalArmSchema = z.enum(["asOf", "no-asOf"]);
export type LongmemevalArm = z.infer<typeof LongmemevalArmSchema>;

export const LongmemevalQuestionTypeSchema = z.enum([
  "single-session-user",
  "single-session-assistant",
  "single-session-preference",
  "temporal-reasoning",
  "knowledge-update",
  "multi-session",
]);
export type LongmemevalQuestionType = z.infer<
  typeof LongmemevalQuestionTypeSchema
>;

export const LongmemevalArmAggregateSchema = z.object({
  scored: z.number().int().nonnegative(),
  em: z.number(),
  f1: z.number(),
  judgeCorrectness: z.number(),
});
export type LongmemevalArmAggregate = z.infer<
  typeof LongmemevalArmAggregateSchema
>;

export const LongmemevalArmSummarySchema = z.object({
  arm: LongmemevalArmSchema,
  aggregate: LongmemevalArmAggregateSchema,
  /** Sparse — only types that had at least one scored question. */
  byQuestionType: z.record(z.string(), LongmemevalArmAggregateSchema),
});
export type LongmemevalArmSummary = z.infer<typeof LongmemevalArmSummarySchema>;

export const LongmemevalPayloadSchema = z.object({
  kind: z.literal("longmemeval"),
  variant: z.string(),
  embeddingModel: z.string(),
  model: z.string(),
  judgeModel: z.string(),
  seed: z.number().int(),
  contextTopK: z.number().int().positive(),
  questionsTotal: z.number().int().nonnegative(),
  notes: z.array(z.string()),
  arms: z.array(LongmemevalArmSummarySchema),
  dbEndpoint: DbEndpointSchema.optional(),
});
export type LongmemevalPayload = z.infer<typeof LongmemevalPayloadSchema>;

/**
 * Dashboard/CLI forensic row when a suite exits non-zero or is canceled —
 * keeps `/evals/$runId` alive after the in-memory live ring TTL, with enough
 * log tail to debug without metrics.
 */
export const EvalTerminalPayloadSchema = z.object({
  kind: z.literal("eval-terminal"),
  outcome: z.enum(["failed", "canceled"]),
  exitCode: z.number().int().nullable(),
  errorMessage: z.string().nullable(),
  /** Newest-last stdout/stderr tail (capped at record time). */
  logTail: z.array(z.string()),
  durationMs: z.number().int().nonnegative().nullable(),
  dbEndpoint: DbEndpointSchema.optional(),
});
export type EvalTerminalPayload = z.infer<typeof EvalTerminalPayloadSchema>;

export const EvalRunPayloadSchema = z.discriminatedUnion("kind", [
  HotpotPerArmPayloadSchema,
  HotpotAnswersPayloadSchema,
  LongmemevalPayloadSchema,
  EvalTerminalPayloadSchema,
]);
export type EvalRunPayload = z.infer<typeof EvalRunPayloadSchema>;

/**
 * One persisted `bun cli eval` invocation (QA quality-over-time tracking).
 * Append-only — a run is recorded once, after it completes or terminates.
 */
export const EvalRunSchema = z.object({
  id: z.uuid(),
  suite: EvalSuiteSchema,
  targetEnv: EvalTargetEnvSchema,
  runId: z.string().min(1),
  gitSha: z.string().nullable(),
  workspaceTag: z.string().nullable(),
  payload: EvalRunPayloadSchema,
  createdAt: z.date(),
});
export type EvalRun = z.infer<typeof EvalRunSchema>;

/** Lifecycle of a dashboard-spawned (or CLI-tracked) eval job. */
export const EvalJobStatusSchema = z.enum([
  "running",
  "succeeded",
  "failed",
  "canceled",
]);
export type EvalJobStatus = z.infer<typeof EvalJobStatusSchema>;

/**
 * Durable job row for live eval processes — survives dashboard restart so the
 * UI can reattach or mark orphans failed. Distinct from append-only `eval_runs`.
 */
export const EvalJobSchema = z.object({
  id: z.uuid(),
  suite: EvalSuiteSchema,
  targetEnv: EvalTargetEnvSchema,
  status: EvalJobStatusSchema,
  pid: z.number().int().nullable(),
  runDir: z.string().min(1),
  provenanceRunId: z.string().min(1),
  startedAt: z.date(),
  updatedAt: z.date(),
  finishedAt: z.date().nullable(),
  exitCode: z.number().int().nullable(),
  errorMessage: z.string().nullable(),
});
export type EvalJob = z.infer<typeof EvalJobSchema>;

const METRIC_KEYS = [
  "recallAt2",
  "recallAt5",
  "recallAt10",
  "ndcgAt10",
  "mrr",
  "map",
] as const satisfies readonly (keyof RetrievalAggregate)[];

const ANSWER_METRIC_KEYS = [
  "em",
  "f1",
  "judgeCorrectness",
  "faithfulness",
] as const;

export interface MetricDelta {
  metric: string;
  baseline: number;
  candidate: number;
  /** candidate - baseline; positive is an improvement for every metric here. */
  delta: number;
}

export type ArmStatus = "scored" | "skipped" | "missing";

export interface ArmComparison {
  arm: RetrievalArm;
  baselineStatus: ArmStatus;
  candidateStatus: ArmStatus;
  /** Present only when both runs scored this arm — a delta against a
   * skipped/missing arm isn't a number, it's a different question. */
  metrics?: MetricDelta[];
}

/**
 * Arm-by-arm, metric-by-metric diff of two hotpot-per-arm runs — the
 * "report deltas vs. the prior run" reading style renkonos-eval/SKILL.md
 * calls for, made structured instead of eyeballed across two report.md files.
 */
export function compareHotpotRuns(
  baseline: HotpotPerArmPayload,
  candidate: HotpotPerArmPayload,
): ArmComparison[] {
  const arms = new Set([
    ...baseline.arms.map((a) => a.arm),
    ...candidate.arms.map((a) => a.arm),
  ]);
  return [...arms].map((arm) => {
    const base = baseline.arms.find((a) => a.arm === arm);
    const cand = candidate.arms.find((a) => a.arm === arm);
    const baselineStatus: ArmStatus = base?.status ?? "missing";
    const candidateStatus: ArmStatus = cand?.status ?? "missing";
    if (
      baselineStatus !== "scored" ||
      candidateStatus !== "scored" ||
      !base ||
      !cand
    ) {
      return { arm, baselineStatus, candidateStatus };
    }
    const metrics = METRIC_KEYS.map((metric) => ({
      metric,
      baseline: base.aggregate[metric],
      candidate: cand.aggregate[metric],
      delta: cand.aggregate[metric] - base.aggregate[metric],
    }));
    return { arm, baselineStatus, candidateStatus, metrics };
  });
}

/** Aggregate answer-metric delta for two hotpot-answers runs. */
export const compareHotpotAnswerRuns = (
  baseline: HotpotAnswersPayload,
  candidate: HotpotAnswersPayload,
): MetricDelta[] =>
  ANSWER_METRIC_KEYS.flatMap((metric) => {
    const base = baseline.aggregate[metric];
    const cand = candidate.aggregate[metric];
    return base === undefined || cand === undefined
      ? []
      : [{ metric, baseline: base, candidate: cand, delta: cand - base }];
  });

export interface LongmemevalArmComparison {
  arm: LongmemevalArm;
  baselineStatus: ArmStatus;
  candidateStatus: ArmStatus;
  metrics?: MetricDelta[];
}

/** Arm-by-arm answer-metric delta for two longmemeval runs. */
export function compareLongmemevalRuns(
  baseline: LongmemevalPayload,
  candidate: LongmemevalPayload,
): LongmemevalArmComparison[] {
  const arms = new Set([
    ...baseline.arms.map((a) => a.arm),
    ...candidate.arms.map((a) => a.arm),
  ]);
  return [...arms].map((arm) => {
    const base = baseline.arms.find((a) => a.arm === arm);
    const cand = candidate.arms.find((a) => a.arm === arm);
    if (!base || !cand) {
      return {
        arm,
        baselineStatus: (base ? "scored" : "missing") as ArmStatus,
        candidateStatus: (cand ? "scored" : "missing") as ArmStatus,
      };
    }
    const metrics: MetricDelta[] = (
      ["em", "f1", "judgeCorrectness"] as const
    ).map((metric) => ({
      metric,
      baseline: base.aggregate[metric],
      candidate: cand.aggregate[metric],
      delta: cand.aggregate[metric] - base.aggregate[metric],
    }));
    return {
      arm,
      baselineStatus: "scored",
      candidateStatus: "scored",
      metrics,
    };
  });
}

const formatFusion = (fusion: FusionProvenance): string =>
  `rrfK=${fusion.rrfK} v=${fusion.vectorWeight} l=${fusion.lexicalWeight} g=${fusion.graphWeight} resonance=${fusion.graphResonance}`;

/**
 * Non-metric differences that make a delta table misleading (wrong embed
 * model, different fusion weights, etc.). Empty means apples-to-apples.
 */
export function describeHotpotRunMismatches(
  baseline: HotpotPerArmPayload,
  candidate: HotpotPerArmPayload,
): string[] {
  const mismatches: string[] = [];
  if (baseline.embeddingModel !== candidate.embeddingModel) {
    mismatches.push(
      `embeddingModel: ${baseline.embeddingModel} → ${candidate.embeddingModel}`,
    );
  }
  if (baseline.completionModel !== candidate.completionModel) {
    mismatches.push(
      `completionModel: ${baseline.completionModel} → ${candidate.completionModel}`,
    );
  }
  if (baseline.searchLimit !== candidate.searchLimit) {
    mismatches.push(
      `searchLimit: ${baseline.searchLimit} → ${candidate.searchLimit}`,
    );
  }
  if (baseline.rerankerConfigured !== candidate.rerankerConfigured) {
    mismatches.push(
      `rerankerConfigured: ${baseline.rerankerConfigured} → ${candidate.rerankerConfigured}`,
    );
  }
  if (
    baseline.rerankerModel &&
    candidate.rerankerModel &&
    baseline.rerankerModel !== candidate.rerankerModel
  ) {
    mismatches.push(
      `rerankerModel: ${baseline.rerankerModel} → ${candidate.rerankerModel}`,
    );
  }
  const baseFusion = baseline.fusion;
  const candFusion = candidate.fusion;
  if (baseFusion && candFusion) {
    if (
      baseFusion.rrfK !== candFusion.rrfK ||
      baseFusion.vectorWeight !== candFusion.vectorWeight ||
      baseFusion.lexicalWeight !== candFusion.lexicalWeight ||
      baseFusion.graphWeight !== candFusion.graphWeight ||
      baseFusion.graphResonance !== candFusion.graphResonance
    ) {
      mismatches.push(
        `fusion: ${formatFusion(baseFusion)} → ${formatFusion(candFusion)}`,
      );
    }
  } else if (baseFusion || candFusion) {
    mismatches.push(
      `fusion: ${baseFusion ? formatFusion(baseFusion) : "unset"} → ${candFusion ? formatFusion(candFusion) : "unset"}`,
    );
  }
  const dbDrift = describeDbEndpointDrift(
    baseline.dbEndpoint,
    candidate.dbEndpoint,
  );
  if (dbDrift) mismatches.push(dbDrift);
  return mismatches;
}

function describeDbEndpointDrift(
  baseline: DbEndpoint | undefined,
  candidate: DbEndpoint | undefined,
): string | undefined {
  if (!baseline || !candidate) return undefined;
  if (
    baseline.host === candidate.host &&
    baseline.port === candidate.port &&
    baseline.database === candidate.database
  ) {
    return undefined;
  }
  return `dbEndpoint: ${formatDbEndpoint(baseline)} → ${formatDbEndpoint(candidate)}`;
}

/** Setup drift between two hotpot-answers runs. */
export function describeHotpotAnswerMismatches(
  baseline: HotpotAnswersPayload,
  candidate: HotpotAnswersPayload,
): string[] {
  const mismatches: string[] = [];
  if (baseline.embeddingModel !== candidate.embeddingModel) {
    mismatches.push(
      `embeddingModel: ${baseline.embeddingModel} → ${candidate.embeddingModel}`,
    );
  }
  if (baseline.model !== candidate.model) {
    mismatches.push(`model: ${baseline.model} → ${candidate.model}`);
  }
  if (baseline.judgeModel !== candidate.judgeModel) {
    mismatches.push(
      `judgeModel: ${baseline.judgeModel} → ${candidate.judgeModel}`,
    );
  }
  if (baseline.contextTopK !== candidate.contextTopK) {
    mismatches.push(
      `contextTopK: ${baseline.contextTopK} → ${candidate.contextTopK}`,
    );
  }
  const dbDrift = describeDbEndpointDrift(
    baseline.dbEndpoint,
    candidate.dbEndpoint,
  );
  if (dbDrift) mismatches.push(dbDrift);
  return mismatches;
}

/** Setup drift between two longmemeval runs. */
export function describeLongmemevalMismatches(
  baseline: LongmemevalPayload,
  candidate: LongmemevalPayload,
): string[] {
  const mismatches: string[] = [];
  if (baseline.variant !== candidate.variant) {
    mismatches.push(`variant: ${baseline.variant} → ${candidate.variant}`);
  }
  if (baseline.embeddingModel !== candidate.embeddingModel) {
    mismatches.push(
      `embeddingModel: ${baseline.embeddingModel} → ${candidate.embeddingModel}`,
    );
  }
  if (baseline.model !== candidate.model) {
    mismatches.push(`model: ${baseline.model} → ${candidate.model}`);
  }
  if (baseline.judgeModel !== candidate.judgeModel) {
    mismatches.push(
      `judgeModel: ${baseline.judgeModel} → ${candidate.judgeModel}`,
    );
  }
  const dbDrift = describeDbEndpointDrift(
    baseline.dbEndpoint,
    candidate.dbEndpoint,
  );
  if (dbDrift) mismatches.push(dbDrift);
  return mismatches;
}

/**
 * Structured compare result shared by the dashboard and `eval_compare_runs`.
 * Absent `error` means the runs are comparable (mismatches may still be
 * non-empty — those are apples-to-oranges warnings, not hard failures).
 */
export type EvalComparison = {
  mismatches: string[];
  /** Present for hotpot-per-arm and longmemeval arm tables. */
  arms?: Array<ArmComparison | LongmemevalArmComparison>;
  /** Present for hotpot-answers aggregate table. */
  metrics?: MetricDelta[];
};

export type EvalComparisonResult = EvalComparison | { error: string };

/** Pure compare of two recorded runs — no DB access. */
export function buildEvalComparison(
  baseline: EvalRun,
  candidate: EvalRun,
): EvalComparisonResult {
  const { payload: base } = baseline;
  const { payload: cand } = candidate;
  if (base.kind !== cand.kind) {
    return {
      error: "Selected runs aren't comparable (different payload kinds).",
    };
  }
  if (base.kind === "eval-terminal" || cand.kind === "eval-terminal") {
    return {
      error: "Failed/canceled runs have no metrics to compare.",
    };
  }
  if (base.kind === "hotpot-per-arm" && cand.kind === "hotpot-per-arm") {
    return {
      mismatches: describeHotpotRunMismatches(base, cand),
      arms: compareHotpotRuns(base, cand),
    };
  }
  if (base.kind === "hotpot-answers" && cand.kind === "hotpot-answers") {
    return {
      mismatches: describeHotpotAnswerMismatches(base, cand),
      metrics: compareHotpotAnswerRuns(base, cand),
    };
  }
  if (base.kind === "longmemeval" && cand.kind === "longmemeval") {
    return {
      mismatches: describeLongmemevalMismatches(base, cand),
      arms: compareLongmemevalRuns(base, cand),
    };
  }
  return { error: "Unsupported payload kind for compare." };
}

/** One-line metric teaser for list UIs / `eval_list_runs`. */
export function summarizeEvalRunTeaser(payload: EvalRunPayload): string {
  switch (payload.kind) {
    case "hotpot-per-arm": {
      const hybrid = payload.arms.find(
        (a) => a.arm === "hybrid" && a.status === "scored",
      );
      return hybrid
        ? `hybrid R@2=${(hybrid.aggregate.recallAt2 * 100).toFixed(1)}%`
        : `${payload.arms.length} arms`;
    }
    case "hotpot-answers":
      return `EM=${(payload.aggregate.em * 100).toFixed(1)}% F1=${(payload.aggregate.f1 * 100).toFixed(1)}%`;
    case "longmemeval":
      return `variant=${payload.variant} arms=${payload.arms.length}`;
    case "eval-terminal":
      return payload.exitCode != null
        ? `${payload.outcome} exit=${payload.exitCode}`
        : payload.outcome;
  }
}
