import { join } from "node:path";
import { isErr } from "@onrails/result";
import type { EvalSuite, EvalTargetEnv } from "@renkonos/core";
import {
  buildEvalEnv,
  type EvalLaunchOptions,
  evalSuiteScript,
  formatDbEndpoint,
  formatRunId,
  longmemevalSubsetRelPath,
  parseDbEndpoint,
  preflightLongmemevalLaunch,
  targetEnvAlignmentWarnings,
} from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { initializeStorage } from "@renkonos/storage";
import { runDoctor } from "../../../../scripts/doctor.ts";
import { type ExecResult, exec } from "../exec.ts";
import { repoRoot } from "../lib.ts";
import { recordTerminalEvalRun } from "./record-terminal-eval-run.ts";

export type { EvalSuite };

export type EvalOptions = EvalLaunchOptions & {
  json?: boolean;
};

export interface EvalReport {
  ok: boolean;
  suite: EvalSuite;
  env: Record<string, string>;
  skippedDeps?: boolean;
  /** Populated when targetEnv vs DATABASE_URL shape disagree (blocked or forced). */
  targetEnvWarnings?: string[];
  error?: string;
  /** Provenance run folder id — use with --resume after interrupt. */
  provenanceRunId?: string;
}

async function resolveDatabaseUrl(): Promise<string | undefined> {
  const settingsResult = await new SettingsLoader().load();
  return !isErr(settingsResult)
    ? settingsResult.value.databaseUrl
    : process.env.DATABASE_URL;
}

/**
 * Label vs URL shape check. Does not set targetEnv from the URL — only
 * detects disagreement so callers can refuse.
 */
export async function collectTargetEnvWarnings(
  targetEnv: EvalTargetEnv,
): Promise<string[]> {
  const databaseUrl = await resolveDatabaseUrl();
  if (!databaseUrl) return [];
  const endpoint = parseDbEndpoint(databaseUrl);
  return !endpoint ? [] : targetEnvAlignmentWarnings(targetEnv, endpoint);
}

async function refuseMismatchedTargetEnv(
  suite: EvalSuite,
  targetEnv: EvalTargetEnv,
  warnings: string[],
): Promise<EvalReport> {
  const databaseUrl = await resolveDatabaseUrl();
  const endpoint = parseDbEndpoint(databaseUrl ?? "");
  const where = endpoint ? formatDbEndpoint(endpoint) : "unparsed DATABASE_URL";
  return {
    ok: false,
    suite,
    env: {},
    targetEnvWarnings: warnings,
    error: [
      `Refusing to run: targetEnv=${targetEnv} disagrees with DATABASE_URL (${where}).`,
      "Fix the connection string or the label — targetEnv does not switch databases.",
      "Escape hatch (intentional only): --force-target-env",
      ...warnings.map((w) => `  - ${w}`),
    ].join("\n"),
  };
}

async function refuseLongmemevalIfBlind(
  opts: EvalOptions,
): Promise<EvalReport | null> {
  if (opts.suite !== "longmemeval") return null;
  const gate = preflightLongmemevalLaunch({
    variant: opts.longmemevalVariant ?? process.env.LONGMEMEVAL_VARIANT,
    arm: opts.longmemevalArm ?? process.env.LONGMEMEVAL_ARM,
  });
  if (!gate.ok) {
    return {
      ok: false,
      suite: opts.suite,
      env: {},
      error: [
        "Refusing longmemeval launch — validity gate:",
        ...gate.violations.map((v) => `  - ${v}`),
        "Escape: --longmemeval-arm asOf (oracle answer quality) or --longmemeval-variant s (A/B).",
      ].join("\n"),
    };
  }
  const subsetPath = join(repoRoot, longmemevalSubsetRelPath(gate.variant));
  return (await Bun.file(subsetPath).exists())
    ? null
    : {
        ok: false,
        suite: opts.suite,
        env: {},
        error: `No vendored '${gate.variant}' subset at ${subsetPath}. Build it with: bun run eval:longmemeval:vendor ${gate.variant}`,
      };
}

const suiteRunsBase = (suite: EvalSuite): string =>
  suite === "longmemeval"
    ? join(repoRoot, "packages/e2e/eval/longmemeval/runs")
    : join(repoRoot, "packages/e2e/eval/hotpot/runs");

async function refuseIfDepsDown(suite: EvalSuite): Promise<EvalReport | null> {
  const { reports } = await runDoctor({ quiet: true });
  const required = ["Postgres Connection", "Ollama API"];
  const failing = required.filter(
    (name) => reports.find((r) => r.name === name)?.ok === false,
  );
  return failing.length === 0
    ? null
    : {
        ok: false,
        suite,
        env: {},
        skippedDeps: true,
        error: `Eval needs ${failing.join(", ")}, which 'doctor' reports as failing.`,
      };
}

type LaunchIds = {
  provenanceRunId: string;
  evalRowId: string;
  evalRunDir: string;
};

function resolveLaunchIds(opts: EvalOptions): LaunchIds {
  const provenanceRunId =
    opts.resumeRunId ?? opts.provenanceRunId ?? formatRunId(new Date());
  return {
    provenanceRunId,
    evalRowId: opts.evalRowId ?? crypto.randomUUID(),
    evalRunDir:
      opts.evalRunDir ?? join(suiteRunsBase(opts.suite), provenanceRunId),
  };
}

type PersistCliTerminalInput = {
  opts: EvalOptions;
  ids: LaunchIds;
  script: string;
  result: ExecResult;
  startedAt: number;
  targetEnv: EvalTargetEnv;
};

async function persistCliTerminalRow(
  input: PersistCliTerminalInput,
): Promise<void> {
  const { opts, ids, script, result, startedAt, targetEnv } = input;
  try {
    const settingsResult = await new SettingsLoader().load();
    if (!isErr(settingsResult)) {
      initializeStorage(settingsResult.value);
    }
    await recordTerminalEvalRun({
      id: ids.evalRowId,
      suite: opts.suite,
      outcome: result.exitCode === 130 ? "canceled" : "failed",
      exitCode: result.exitCode,
      errorMessage: `${script} exited ${result.exitCode}`,
      runId: ids.provenanceRunId,
      durationMs: Date.now() - startedAt,
      targetEnv,
      forceTargetEnv: opts.forceTargetEnv,
      logTail: result.stderr
        ? result.stderr.split(/\r?\n/).filter(Boolean).slice(-100)
        : [],
    });
  } catch (err) {
    console.warn("[eval] could not record terminal row:", err);
  }
  if (result.exitCode === 130 && !opts.json) {
    console.error(
      `\nInterrupted — resume with:\n  bun cli eval ${opts.suite} --resume ${ids.provenanceRunId}`,
    );
  }
}

/**
 * Wraps the root `eval:hotpot*` scripts and pins the provider-routing env
 * that renkonos-eval/SKILL.md calls out as the silent-zero footgun — vector
 * arm scores 0% if embeddings route to OpenRouter instead of Ollama.
 */
export async function evalCommand(opts: EvalOptions): Promise<EvalReport> {
  const depsRefuse = await refuseIfDepsDown(opts.suite);
  if (depsRefuse) return depsRefuse;

  const targetEnv = opts.targetEnv ?? "dev";
  const targetEnvWarnings = await collectTargetEnvWarnings(targetEnv);
  if (targetEnvWarnings.length > 0 && !opts.forceTargetEnv) {
    return refuseMismatchedTargetEnv(opts.suite, targetEnv, targetEnvWarnings);
  }
  if (targetEnvWarnings.length > 0 && opts.forceTargetEnv && !opts.json) {
    for (const warning of targetEnvWarnings) {
      console.warn(`⚠ forced past targetEnv guard: ${warning}`);
    }
  }

  const longmemevalRefuse = await refuseLongmemevalIfBlind(opts);
  if (longmemevalRefuse) return longmemevalRefuse;

  const ids = resolveLaunchIds(opts);
  await Bun.write(join(ids.evalRunDir, ".keep"), "");
  const env = buildEvalEnv(
    {
      ...opts,
      resumeRunId: opts.resumeRunId,
      provenanceRunId: ids.provenanceRunId,
      evalRunDir: ids.evalRunDir,
      evalRowId: ids.evalRowId,
    },
    targetEnv,
  );
  const script = evalSuiteScript(opts.suite);
  const startedAt = Date.now();
  const result = await exec(["bun", "run", script], {
    cwd: repoRoot,
    env,
    capture: opts.json,
  });

  if (!result.ok && result.exitCode !== 0) {
    await persistCliTerminalRow({
      opts,
      ids,
      script,
      result,
      startedAt,
      targetEnv,
    });
  }

  return {
    ok: result.ok,
    suite: opts.suite,
    env,
    provenanceRunId: ids.provenanceRunId,
    targetEnvWarnings:
      targetEnvWarnings.length > 0 ? targetEnvWarnings : undefined,
    error: result.ok ? undefined : `${script} exited ${result.exitCode}`,
  };
}
