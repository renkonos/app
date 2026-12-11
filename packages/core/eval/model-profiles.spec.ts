import { describe, expect, test } from "bun:test";
import {
  EVAL_MODEL_PROFILE_ENV,
  EVAL_MODEL_PROFILES,
  type EvalModelProfile,
  parseModelProfileName,
  resolveModelProfile,
} from "./model-profiles";

const PROFILES = Object.entries(EVAL_MODEL_PROFILES);

/** Family = the tag up to `:`; judge and answer must never share one. */
const family = (tag: string): string => tag.split(":")[0] ?? tag;

describe("EVAL_MODEL_PROFILES", () => {
  test.each(PROFILES)("%s never self-grades", (_name, profile) => {
    expect(profile.judge).not.toBe(profile.answer);
    expect(family(profile.judge)).not.toBe(family(profile.answer));
  });

  // The 2026-08-07 failure in one assertion: an MLX build cannot be pulled on
  // the x86_64 prod box, so no prod tag may carry the suffix.
  test("prod pins no MLX build", () => {
    const prod: EvalModelProfile = EVAL_MODEL_PROFILES.prod;
    for (const tag of Object.values(prod)) {
      expect(tag).not.toContain("-mlx");
    }
  });

  test("dev pins the MLX builds it has the hardware for", () => {
    expect(EVAL_MODEL_PROFILES.dev.answer).toContain("-mlx");
    expect(EVAL_MODEL_PROFILES.dev.judge).toContain("-mlx");
  });

  // Completion tags are stack-specific; embeddings happen to be portable, and
  // the suites rely on that to stay comparable across stacks.
  test("the stacks share an embedding model but no completion tag", () => {
    const { dev, prod } = EVAL_MODEL_PROFILES;
    expect(dev.embedding).toBe(prod.embedding);
    expect(dev.answer).not.toBe(prod.answer);
    expect(dev.judge).not.toBe(prod.judge);
    expect(dev.extraction).not.toBe(prod.extraction);
  });
});

describe("resolveModelProfile", () => {
  test("defaults to dev when nothing is set", () => {
    expect(resolveModelProfile({})).toEqual(EVAL_MODEL_PROFILES.dev);
  });

  test("follows the target env when no override is given", () => {
    expect(resolveModelProfile({ EVAL_TARGET_ENV: "prod" })).toEqual(
      EVAL_MODEL_PROFILES.prod,
    );
  });

  // The combination EVAL_TARGET_ENV alone cannot express: a run labelled dev
  // whose daemon is Linux, which is what 2026-08-07 actually was.
  test("the override wins over the target env", () => {
    const profile = resolveModelProfile({
      EVAL_TARGET_ENV: "dev",
      [EVAL_MODEL_PROFILE_ENV]: "prod",
    });

    expect(profile).toEqual(EVAL_MODEL_PROFILES.prod);
  });

  test("ignores an unrecognised name rather than failing the run", () => {
    expect(
      resolveModelProfile({ [EVAL_MODEL_PROFILE_ENV]: "staging" }),
    ).toEqual(EVAL_MODEL_PROFILES.dev);
  });
});

describe("parseModelProfileName", () => {
  test.each([
    ["dev", "dev"],
    ["prod", "prod"],
    ["  prod  ", "prod"],
  ])("accepts %p", (raw, expected) => {
    expect(parseModelProfileName(raw)).toBe(expected as "dev" | "prod");
  });

  test.each([undefined, "", "staging", "DEV"])("rejects %p", (raw) => {
    expect(parseModelProfileName(raw)).toBeUndefined();
  });
});
