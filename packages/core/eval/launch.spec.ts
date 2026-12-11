import { describe, expect, test } from "bun:test";
import {
  buildEvalEnv,
  EVAL_PROVENANCE_RUN_ID_ENV,
  EVAL_RESUME_ENV,
  EVAL_RUN_DIR_ENV,
  EVAL_SUITE_SCRIPT,
  formatRunId,
  isLongmemevalAbBlind,
  preflightLongmemevalLaunch,
  RECORDED_EVAL_SUITES,
  RENKONOS_EVAL_ROW_ID_ENV,
  resolveEvalRowIdFromEnv,
} from "./launch";
import { EVAL_MODEL_PROFILES } from "./model-profiles";

describe("buildEvalEnv", () => {
  test("defaults embedding to ollama and concurrency to 2", () => {
    const env = buildEvalEnv({ suite: "hotpot" }, "dev");
    expect(env.RENKONOS_EMBEDDING_PROVIDER).toBe("ollama");
    expect(env.HOTPOT_CONCURRENCY).toBe("2");
    expect(env.EVAL_TARGET_ENV).toBe("dev");
    expect(env.EVAL_FORCE_TARGET_ENV).toBeUndefined();
  });

  test("sets force + models when provided", () => {
    const env = buildEvalEnv(
      {
        suite: "hotpot-answers",
        embeddingModel: "nomic-embed-text",
        extractionProvider: "openrouter",
        extractionModel: "google/gemma-4-26b-a4b-it",
        forceTargetEnv: true,
        concurrency: 1,
      },
      "prod",
    );
    expect(env.EVAL_FORCE_TARGET_ENV).toBe("1");
    expect(env.HOTPOT_EMBEDDING_MODEL).toBe("nomic-embed-text");
    expect(env.RENKONOS_EXTRACTION_PROVIDER).toBe("openrouter");
    expect(env.RENKONOS_EXTRACTION_MODEL).toBe("google/gemma-4-26b-a4b-it");
    expect(env.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS).toBe("300000");
    expect(env.HOTPOT_CONCURRENCY).toBe("1");
    expect(env.EVAL_TARGET_ENV).toBe("prod");
  });

  test("sets answer/judge model env, shared by hotpot-answers and longmemeval", () => {
    const env = buildEvalEnv(
      {
        suite: "longmemeval",
        answerModel: "qwen3.6:35b-mlx",
        judgeModel: "gemma4:31b-mlx",
      },
      "dev",
    );
    expect(env.HOTPOT_ANSWER_MODEL).toBe("qwen3.6:35b-mlx");
    expect(env.HOTPOT_JUDGE_MODEL).toBe("gemma4:31b-mlx");
  });

  // Pinned rather than omitted: leaving these unset let the child fall through
  // to a hardcoded MLX tag, which is unpullable on the x86_64 prod box.
  test("falls back to the target env's profile when unset", () => {
    const dev = buildEvalEnv({ suite: "hotpot-answers" }, "dev");
    expect(dev.HOTPOT_ANSWER_MODEL).toBe(EVAL_MODEL_PROFILES.dev.answer);
    expect(dev.HOTPOT_JUDGE_MODEL).toBe(EVAL_MODEL_PROFILES.dev.judge);
    expect(dev.EVAL_MODEL_PROFILE).toBe("dev");

    const prod = buildEvalEnv({ suite: "hotpot-answers" }, "prod");
    expect(prod.HOTPOT_ANSWER_MODEL).toBe(EVAL_MODEL_PROFILES.prod.answer);
    expect(prod.HOTPOT_JUDGE_MODEL).toBe(EVAL_MODEL_PROFILES.prod.judge);
    expect(prod.RENKONOS_EXTRACTION_MODEL).toBe(
      EVAL_MODEL_PROFILES.prod.extraction,
    );
    expect(prod.EVAL_MODEL_PROFILE).toBe("prod");
  });

  test("pins longmemeval variant/arm only for that suite", () => {
    const hotpot = buildEvalEnv(
      {
        suite: "hotpot",
        longmemevalVariant: "s",
        longmemevalArm: "asOf",
      },
      "dev",
    );
    expect(hotpot.LONGMEMEVAL_VARIANT).toBeUndefined();
    expect(hotpot.LONGMEMEVAL_ARM).toBeUndefined();

    const lme = buildEvalEnv(
      {
        suite: "longmemeval",
        longmemevalVariant: "s",
        longmemevalArm: "asOf",
      },
      "dev",
    );
    expect(lme.LONGMEMEVAL_VARIANT).toBe("s");
    expect(lme.LONGMEMEVAL_ARM).toBe("asOf");
  });

  test("maps every suite to a root script", () => {
    for (const suite of Object.keys(EVAL_SUITE_SCRIPT)) {
      expect(
        EVAL_SUITE_SCRIPT[suite as keyof typeof EVAL_SUITE_SCRIPT],
      ).toMatch(/^eval/);
    }
    expect(RECORDED_EVAL_SUITES).toContain("hotpot");
  });

  test("pins resume, run dir, provenance, and row id", () => {
    const id = "00000000-0000-4000-8000-000000000042";
    const env = buildEvalEnv(
      {
        suite: "hotpot-answers",
        resumeRunId: "2026-08-06T0100Z",
        evalRunDir: "/tmp/eval-run",
        provenanceRunId: "2026-08-06T0100Z",
        evalRowId: id,
      },
      "dev",
    );
    expect(env[EVAL_RESUME_ENV]).toBe("2026-08-06T0100Z");
    expect(env[EVAL_RUN_DIR_ENV]).toBe("/tmp/eval-run");
    expect(env[EVAL_PROVENANCE_RUN_ID_ENV]).toBe("2026-08-06T0100Z");
    expect(env[RENKONOS_EVAL_ROW_ID_ENV]).toBe(id);
  });
});

describe("formatRunId", () => {
  test("formats UTC minute precision", () => {
    expect(formatRunId(new Date("2026-08-06T04:12:33.456Z"))).toBe(
      "2026-08-06T0412Z",
    );
  });
});

describe("preflightLongmemevalLaunch", () => {
  test("refuses oracle A/B (default)", () => {
    const result = preflightLongmemevalLaunch({});
    expect(result.ok).toBe(false);
    expect(isLongmemevalAbBlind(result.variant, result.arms.length)).toBe(true);
    expect(result.violations[0]).toContain("Vendor '_s'");
  });

  test("allows oracle single-arm and s A/B", () => {
    expect(preflightLongmemevalLaunch({ arm: "asOf" }).ok).toBe(true);
    expect(preflightLongmemevalLaunch({ variant: "s" }).ok).toBe(true);
    expect(
      preflightLongmemevalLaunch({ variant: "s", arm: "no-asOf" }).ok,
    ).toBe(true);
  });
});

describe("resolveEvalRowIdFromEnv", () => {
  test("returns null when unset or invalid", () => {
    expect(resolveEvalRowIdFromEnv({})).toBeNull();
    expect(
      resolveEvalRowIdFromEnv({ [RENKONOS_EVAL_ROW_ID_ENV]: "not-a-uuid" }),
    ).toBeNull();
  });

  test("returns a trimmed UUID when set", () => {
    const id = "00000000-0000-4000-8000-000000000099";
    expect(
      resolveEvalRowIdFromEnv({ [RENKONOS_EVAL_ROW_ID_ENV]: ` ${id} ` }),
    ).toBe(id);
  });
});
