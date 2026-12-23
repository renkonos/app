import { z } from "zod";
import { EVAL_MODEL_PROFILE_ENV, EVAL_MODEL_PROFILES } from "./model-profiles";
import type { EvalTargetEnv } from "./run";
import { type EvalSuite, EvalSuiteSchema } from "./run";

/** Root `package.json` script name for each `bun cli eval <suite>`. */
export const EVAL_SUITE_SCRIPT: Record<EvalSuite, string> = {
  hotpot: "eval:hotpot",
  "hotpot-hybrid": "eval:hotpot:hybrid",
  "hotpot-answers": "eval:hotpot:answers",
  "hotpot-report": "eval:hotpot:report",
  "hotpot-compare-embed": "eval:hotpot:compare-embed",
  longmemeval: "eval:longmemeval",
  smoke: "eval:smoke",
  legacy: "eval",
};

/**
 * Suites that persist a row to `eval_runs` after completion — the set the
 * dashboard Run form and history/compare surfaces.
 */
export const RECORDED_EVAL_SUITES = [
  "hotpot",
  "hotpot-answers",
  "longmemeval",
] as const satisfies readonly EvalSuite[];

export type RecordedEvalSuite = (typeof RECORDED_EVAL_SUITES)[number];

export const RecordedEvalSuiteSchema = z.enum(RECORDED_EVAL_SUITES);

export const EvalLaunchProviderSchema = z.enum(["ollama", "openrouter"]);
export type EvalLaunchProvider = z.infer<typeof EvalLaunchProviderSchema>;

/** LongMemEval upstream subset variants (committed: `oracle`; vendored: `s`/`m`). */
export const LongMemEvalVariantSchema = z.enum(["oracle", "s", "m"]);
export type LongMemEvalVariant = z.infer<typeof LongMemEvalVariantSchema>;

/** Temporal A/B arms — omit for both (the comparison). */
export const LongMemEvalArmSchema = z.enum(["asOf", "no-asOf"]);
export type LongMemEvalArm = z.infer<typeof LongMemEvalArmSchema>;

export const LONGMEMEVAL_ARMS = LongMemEvalArmSchema.options;

/** Cheap, fast extraction model: the eval default and the wizard's recommendation. */
export const DEFAULT_OPENROUTER_EXTRACTION_MODEL = "google/gemma-4-26b-a4b-it";

/**
 * When the dashboard/CLI spawns an eval, it sets this to the runner id so
 * `recordEvalRunBestEffort` can insert `eval_runs` with the same UUID.
 */
export const RENKONOS_EVAL_ROW_ID_ENV = "RENKONOS_EVAL_ROW_ID";
export const EVAL_RESUME_ENV = "EVAL_RESUME";
export const EVAL_RUN_DIR_ENV = "EVAL_RUN_DIR";
export const EVAL_PROVENANCE_RUN_ID_ENV = "EVAL_PROVENANCE_RUN_ID";

/** UTC run folder tag, minute precision: `2026-06-26T0412Z`. */
export function formatRunId(date = new Date()): string {
  const iso = date.toISOString();
  const [datePart, timePart] = iso.split("T");
  if (!datePart || !timePart) {
    return iso.replace(/:/g, "").replace(/\.\d{3}Z$/, "Z");
  }
  const hhmm = timePart.slice(0, 5).replace(":", "");
  return `${datePart}T${hhmm}Z`;
}

/**
 * Relative to the monorepo root. Only `oracle` is committed; `s`/`m` come from
 * `bun run eval:longmemeval:vendor <variant>`.
 */
export const longmemevalSubsetRelPath = (
  variant: LongMemEvalVariant,
): string =>
  variant === "oracle"
    ? "packages/e2e/eval/longmemeval/longmemeval-subset.json"
    : `packages/e2e/eval/longmemeval/longmemeval-subset-${variant}.json`;

/**
 * Oracle has evidence sessions only — a time bound has nothing to exclude, so
 * asOf vs no-asOf retrieve the same context (+0.0pp by construction).
 * Mirror of packages/e2e/eval/validity `isAbBlindToVariant`.
 */
export const isLongmemevalAbBlind = (
  variant: string,
  armCount: number,
): boolean => variant.trim() === "oracle" && armCount > 1;

export type LongmemevalLaunchPreflight = {
  ok: boolean;
  variant: LongMemEvalVariant;
  arms: readonly LongMemEvalArm[];
  violations: string[];
};

export type LongmemevalLaunchPreflightInput = {
  variant?: string | undefined;
  arm?: string | undefined;
};

/**
 * Pre-spawn gate for longmemeval. Defaults match the harness: variant `oracle`,
 * both arms — which is exactly the blind A/B the validity check refuses.
 */
export function preflightLongmemevalLaunch(
  opts: LongmemevalLaunchPreflightInput,
): LongmemevalLaunchPreflight {
  const rawVariant = opts.variant?.trim() || "oracle";
  const variantParsed = LongMemEvalVariantSchema.safeParse(rawVariant);
  const variant: LongMemEvalVariant = variantParsed.success
    ? variantParsed.data
    : "oracle";

  const violations: string[] = [];
  if (!variantParsed.success) {
    violations.push(
      `unknown LONGMEMEVAL_VARIANT '${rawVariant}' (expected ${LongMemEvalVariantSchema.options.join(", ")})`,
    );
  }

  let arms: readonly LongMemEvalArm[] = LONGMEMEVAL_ARMS;
  const named = opts.arm?.trim();
  if (named) {
    const armParsed = LongMemEvalArmSchema.safeParse(named);
    if (!armParsed.success) {
      violations.push(
        `unknown LONGMEMEVAL_ARM '${named}' (expected ${LONGMEMEVAL_ARMS.join(" or ")})`,
      );
    } else {
      arms = [armParsed.data];
    }
  }

  if (isLongmemevalAbBlind(variant, arms.length)) {
    violations.push(
      `asOf A/B on the '${variant}' variant: evidence sessions only, no distractors — both arms retrieve the same context (+0.0pp by construction). Vendor '_s' (LONGMEMEVAL_VARIANT=s, bun run eval:longmemeval:vendor s) or pick a single arm for answer quality.`,
    );
  }

  return {
    ok: violations.length === 0,
    variant,
    arms,
    violations,
  };
}

/** Knobs that become env vars for a spawned `bun run eval:*` child. */
export type EvalLaunchOptions = {
  suite: EvalSuite;
  /** Defaults to "ollama" — OpenRouter has no `bge-m3:latest` tag. */
  embeddingProvider?: EvalLaunchProvider;
  embeddingModel?: string;
  extractionProvider?: EvalLaunchProvider;
  extractionModel?: string;
  /** Answer/QA model for `hotpot-answers` and `longmemeval`. Settings-resolved when unset. */
  answerModel?: string;
  /** Grading model. Settings-resolved when unset — see `resolveJudgeModel`'s
   *  self-grading skip in `packages/e2e/eval/hotpot/answer-eval.ts`. */
  judgeModel?: string;
  /** Defaults to 2 — higher hangs local single-GPU providers. */
  concurrency?: number;
  /** Explicit stack label — never inferred from DATABASE_URL. */
  targetEnv?: EvalTargetEnv;
  /** Escape hatch when targetEnv disagrees with DATABASE_URL shape. */
  forceTargetEnv?: boolean;
  /** LongMemEval subset variant (`oracle` committed; `s` needs vendor). */
  longmemevalVariant?: LongMemEvalVariant;
  /** When set, run only this arm (escape for oracle answer-quality). */
  longmemevalArm?: LongMemEvalArm;
  /** Resume a prior run id (EVAL_RESUME) — skip journaled scores. */
  resumeRunId?: string;
  /** Absolute run directory for journal + logs (EVAL_RUN_DIR). */
  evalRunDir?: string;
  /** Pin provenance run id folder name (EVAL_PROVENANCE_RUN_ID). */
  provenanceRunId?: string;
  /** Stable eval_runs / eval_jobs row id (RENKONOS_EVAL_ROW_ID). */
  evalRowId?: string;
};

export const EvalLaunchOptionsSchema = z.object({
  suite: EvalSuiteSchema,
  embeddingProvider: EvalLaunchProviderSchema.optional(),
  embeddingModel: z.string().min(1).optional(),
  extractionProvider: EvalLaunchProviderSchema.optional(),
  extractionModel: z.string().min(1).optional(),
  answerModel: z.string().min(1).optional(),
  judgeModel: z.string().min(1).optional(),
  concurrency: z.number().int().positive().max(64).optional(),
  targetEnv: z.enum(["dev", "prod"]).optional(),
  forceTargetEnv: z.boolean().optional(),
  longmemevalVariant: LongMemEvalVariantSchema.optional(),
  longmemevalArm: LongMemEvalArmSchema.optional(),
  resumeRunId: z.string().min(1).optional(),
  evalRunDir: z.string().min(1).optional(),
  provenanceRunId: z.string().min(1).optional(),
  evalRowId: z.string().uuid().optional(),
});

/**
 * Build the env overlay for a root `eval:*` script. Callers merge into
 * `process.env` (or spawn env) — does not mutate the parent process.
 */
export function buildEvalEnv(
  opts: EvalLaunchOptions,
  targetEnv: EvalTargetEnv,
): Record<string, string> {
  // Pinned, not left to the child to re-derive: the spawned run must resolve
  // the same tags this launcher validated, and MLX builds exist on dev only.
  const profile = EVAL_MODEL_PROFILES[targetEnv];
  const env: Record<string, string> = {
    RENKONOS_EMBEDDING_PROVIDER: opts.embeddingProvider ?? "ollama",
    HOTPOT_CONCURRENCY: String(opts.concurrency ?? 2),
    EVAL_TARGET_ENV: targetEnv,
    [EVAL_MODEL_PROFILE_ENV]: targetEnv,
    HOTPOT_ANSWER_MODEL: opts.answerModel ?? profile.answer,
    HOTPOT_JUDGE_MODEL: opts.judgeModel ?? profile.judge,
    HOTPOT_EMBEDDING_MODEL: opts.embeddingModel ?? profile.embedding,
  };
  if (opts.forceTargetEnv) {
    env.EVAL_FORCE_TARGET_ENV = "1";
  }
  if (opts.extractionProvider === "openrouter") {
    env.RENKONOS_EXTRACTION_PROVIDER = "openrouter";
    env.RENKONOS_EXTRACTION_MODEL =
      opts.extractionModel ?? DEFAULT_OPENROUTER_EXTRACTION_MODEL;
    env.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS = "300000";
  } else {
    env.RENKONOS_EXTRACTION_PROVIDER = "ollama";
    env.RENKONOS_EXTRACTION_MODEL = opts.extractionModel ?? profile.extraction;
  }
  if (opts.suite === "longmemeval") {
    if (opts.longmemevalVariant) {
      env.LONGMEMEVAL_VARIANT = opts.longmemevalVariant;
    }
    if (opts.longmemevalArm) {
      env.LONGMEMEVAL_ARM = opts.longmemevalArm;
    }
  }
  if (opts.resumeRunId) {
    env[EVAL_RESUME_ENV] = opts.resumeRunId;
  }
  if (opts.evalRunDir) {
    env[EVAL_RUN_DIR_ENV] = opts.evalRunDir;
  }
  if (opts.provenanceRunId) {
    env[EVAL_PROVENANCE_RUN_ID_ENV] = opts.provenanceRunId;
  }
  if (opts.evalRowId) {
    env[RENKONOS_EVAL_ROW_ID_ENV] = opts.evalRowId;
  }
  return env;
}

export const evalSuiteScript = (suite: EvalSuite): string =>
  EVAL_SUITE_SCRIPT[suite];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Parse a dashboard-supplied row id from env, or null if absent/invalid. */
export function resolveEvalRowIdFromEnv(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env[RENKONOS_EVAL_ROW_ID_ENV]?.trim();
  return !raw || !UUID_RE.test(raw) ? null : raw;
}
