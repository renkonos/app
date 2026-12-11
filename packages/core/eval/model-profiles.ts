import type { EvalTargetEnv } from "./run";

/**
 * Which model tags an eval may call, per stack.
 *
 * The two stacks share almost no completion tags, and that is not a naming
 * accident — it is hardware. Dev is Apple Silicon and runs MLX builds
 * (`qwen3.6:35b-mlx`, `gemma4:31b-mlx`), which exist only on macOS. Prod
 * (`renkonos`) is x86_64 and runs GGUF quants (`qwen3.6:35b-a3b-q4_K_M`,
 * `gemma4:31b-it-qat`). Verified against `/api/tags` on both, 2026-08-10. The
 * only overlap is embeddings: `bge-m3:latest` is served on each.
 *
 * Before this table the answer and judge defaults were single MLX constants in
 * `packages/e2e/eval/hotpot/answer-eval.ts`. That is why the LongMemEval run of
 * 2026-08-07 failed all 11 questions it attempted on `model 'gemma4:31b-mlx'
 * not found`: the judge fell through to an MLX tag while the run's daemon was
 * Linux, where no MLX build can be pulled at all. A tag is not portable between
 * these stacks, so a default cannot be a constant.
 *
 * Judge is a different family from answer in both profiles, so no profile can
 * be self-grading before `resolveJudgeModel` even applies its skip logic.
 */
export interface EvalModelProfile {
  /** QA/answer generation. */
  answer: string;
  /** Grading. Must differ in family from {@link answer}. */
  judge: string;
  /** Graph extraction during ingest. */
  extraction: string;
  /** Embeddings. Portable across stacks today; still stated per profile. */
  embedding: string;
}

export const EVAL_MODEL_PROFILES: Record<EvalTargetEnv, EvalModelProfile> = {
  dev: {
    answer: "qwen3.6:35b-mlx",
    judge: "gemma4:31b-mlx",
    extraction: "gemma4:31b-mlx",
    embedding: "bge-m3:latest",
  },
  prod: {
    answer: "qwen3.6:35b-a3b-q4_K_M",
    judge: "gemma4:31b-it-qat",
    extraction: "gemma4:31b-it-qat",
    embedding: "bge-m3:latest",
  },
};

/**
 * Env var selecting the profile, independent of `EVAL_TARGET_ENV`.
 *
 * These are genuinely different axes and conflating them is what hid the
 * 2026-08-07 failure: `EVAL_TARGET_ENV` is the stack label an `eval_runs` row
 * is written under (deliberately never inferred — see `EvalTargetEnvSchema`),
 * while the profile has to follow whichever Ollama daemon the run actually
 * calls. That run was labelled `dev` and reached a Linux daemon, a combination
 * `EVAL_TARGET_ENV` alone cannot express.
 *
 * Defaulting to the target env keeps the aligned case — the overwhelmingly
 * common one — free of configuration.
 */
export const EVAL_MODEL_PROFILE_ENV = "EVAL_MODEL_PROFILE";

/** Parse a profile name, ignoring anything unrecognised. */
export const parseModelProfileName = (
  raw: string | undefined,
): EvalTargetEnv | undefined => {
  const name = raw?.trim();
  return name === "dev" || name === "prod" ? name : undefined;
};

/**
 * The profile a run should use: explicit override, else the target env, else
 * dev — the stack a bare `bun run eval:*` is overwhelmingly launched from.
 */
export const resolveModelProfile = (
  env: Readonly<Record<string, string | undefined>> = process.env,
): EvalModelProfile => {
  const name =
    parseModelProfileName(env[EVAL_MODEL_PROFILE_ENV]) ??
    parseModelProfileName(env.EVAL_TARGET_ENV) ??
    "dev";
  return EVAL_MODEL_PROFILES[name];
};
