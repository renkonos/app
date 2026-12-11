import { type CheckStatus, runDoctor } from "../../../../scripts/doctor.ts";
import { exec } from "../exec.ts";
import { repoRoot } from "../lib.ts";

export type TestTier = "unit" | "integration" | "smoke" | "e2e" | "all";

const TIER_SCRIPT: Record<TestTier, string> = {
  unit: "test:unit",
  integration: "test:integration",
  smoke: "test:smoke",
  e2e: "test:e2e",
  all: "test:all",
};

// Which doctor checks (by name) must pass before a tier can run — see
// renkonos-test/SKILL.md "Verify deps before dep-bound tiers".
const TIER_REQUIRES: Record<TestTier, string[]> = {
  unit: [],
  integration: ["Postgres Connection"],
  smoke: ["Ollama API"],
  e2e: ["Postgres Connection"],
  all: ["Postgres Connection", "Ollama API"],
};

export interface TestOptions {
  tier: TestTier;
  /** Scope to one workspace, e.g. `@renkonos/storage` (passed as `bun run --filter`). */
  filter?: string;
  json?: boolean;
}

export interface TestReport {
  ok: boolean;
  tier: TestTier;
  skippedDeps?: boolean;
  error?: string;
}

/** Wraps the root `test:*` scripts — never hand-rolls `bun test <dir>` (see renkonos-test/SKILL.md). */
export async function testCommand(opts: TestOptions): Promise<TestReport> {
  const required = TIER_REQUIRES[opts.tier];
  if (required.length > 0) {
    const { reports } = await runDoctor({ quiet: true });
    // The test suites hard-wire their deps (smoke always talks to Ollama), so a
    // check the doctor skipped because settings don't use it is still unmet.
    const unmet = new Set<CheckStatus>(["fail", "skip"]);
    const failing = required.filter((name) => {
      const status = reports.find((r) => r.name === name)?.status;
      return status !== undefined && unmet.has(status);
    });
    if (failing.length > 0) {
      return {
        ok: false,
        tier: opts.tier,
        skippedDeps: true,
        error:
          `Tier "${opts.tier}" needs ${failing.join(", ")}, which 'doctor' reports ` +
          "as failing or skipped. Bring the dependency up, or fall back to 'renkonos test unit'.",
      };
    }
  }

  const args = opts.filter
    ? ["run", "--filter", opts.filter, TIER_SCRIPT[opts.tier]]
    : ["run", TIER_SCRIPT[opts.tier]];

  const result = await exec(["bun", ...args], {
    cwd: repoRoot,
    capture: opts.json,
  });

  return {
    ok: result.ok,
    tier: opts.tier,
    error: result.ok
      ? undefined
      : `bun ${args.join(" ")} exited ${result.exitCode}`,
  };
}
