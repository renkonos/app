import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  ENV_KEYS_READ_BY_CHECKS,
  runDoctor,
} from "../../../../scripts/doctor.ts";
import { exec } from "../exec.ts";
import { parseEnv, repoRoot } from "../lib.ts";

export const DEFAULT_CHECKOUT = "/opt/renkonos";

export type DeployAction =
  | "deploy"
  | "status"
  | "logs"
  | "up"
  | "down"
  | "build"
  | "backup"
  | "push"
  | "restore-check"
  | "prune";

export interface DeployOptions {
  action: DeployAction;
  /** Dedicated prod checkout — never the dev working copy. Defaults to `/opt/renkonos`. */
  checkout?: string;
  /** Must be passed explicitly — no silent default (see guard below). */
  composeFile?: string;
  /** Explicitly allow the CLI to run from the dedicated prod checkout itself. */
  hostMode?: boolean;
  /** Extra positional args: service names for `deploy`, a service for `logs`, a dir for `backup`, a tag for `push`. */
  args?: string[];
  /** Required to run `down` (stops the whole stack, including Postgres). */
  yes?: boolean;
  json?: boolean;
}

export interface DeployReport {
  ok: boolean;
  error?: string;
  postVerify?: { healthOk: boolean; doctorOk: boolean };
}

async function withEnvOverride<T>(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<T>,
): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(overrides)) {
    prev[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/**
 * A few doctor checks (`.env.prod` existence/permissions, the bun-reachable-
 * by-service-units ACL walk) resolve their paths relative to `process.cwd()`
 * rather than an env var, so `withEnvOverride` alone doesn't retarget them —
 * run from the dev checkout they'd silently check the dev repo's own cwd
 * (no `.env.prod` there) and report the trivially-true "not a production
 * checkout" answer instead of inspecting the checkout that was just deployed.
 */
async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(prev);
  }
}

/**
 * Curl the health route + run `doctor`'s fallback-metrics check against the
 * checkout's own `.env.prod` — the `renkonos-deploy` SKILL.md "Post-deploy
 * verification" section, done automatically instead of by hand.
 */
async function verifyDeploy(
  checkout: string,
  quiet: boolean | undefined,
): Promise<{ healthOk: boolean; doctorOk: boolean }> {
  const envFile = await parseEnv(resolve(checkout, ".env.prod"));
  const port = envFile.RENKONOS_PORT || "4861";
  const apiKey = envFile.RENKONOS_API_KEY;

  let healthOk = false;
  try {
    const res = await fetch(`http://localhost:${port}/`, {
      headers: apiKey ? { "X-API-Key": apiKey } : undefined,
    });
    healthOk = res.ok;
  } catch {
    healthOk = false;
  }

  // Several doctor checks fall back to process.env (DATABASE_URL,
  // RENKONOS_BROWSER_CDP_ENDPOINT, ...), which — run from the dev checkout —
  // are the dev host's own values, not the deployed checkout's. Override
  // every key doctor reads (or clear it) from the checkout's own .env.prod,
  // and run from the checkout's directory, so every check targets what was
  // actually just deployed instead of whatever the CLI process's own repo
  // happens to hold.
  const overrides = Object.fromEntries(
    ENV_KEYS_READ_BY_CHECKS.map((key) => [key, envFile[key]]),
  );
  const { ok: doctorOk } = await withCwd(checkout, () =>
    withEnvOverride(overrides, () => runDoctor({ quiet })),
  );

  return { healthOk, doctorOk };
}

/** `iac/docker-compose.prod*.yml` candidates found in the checkout, for the no-`--compose-file` error. */
export function findComposeFileCandidates(checkout: string): string[] {
  try {
    return readdirSync(join(checkout, "iac"))
      .filter((name) => /^docker-compose\.prod.*\.ya?ml$/.test(name))
      .map((name) => `iac/${name}`)
      .sort();
  } catch {
    return [];
  }
}

function validateDeployGuards(
  opts: DeployOptions,
  checkout: string,
): { error: string } | { composeFile: string } {
  if (opts.hostMode && checkout !== repoRoot) {
    return {
      error:
        "`--host-mode` is only valid when the CLI is running from the dedicated " +
        `production checkout (${checkout}). Run it there, or omit --host-mode ` +
        "from a separate control checkout.",
    };
  }

  if (!opts.hostMode && checkout === repoRoot) {
    return {
      error:
        `Refusing to deploy from the dev checkout (${repoRoot}). Production ` +
        `deploys from a dedicated checkout, default ${DEFAULT_CHECKOUT} — pass ` +
        "--checkout if this really is a separate, dedicated directory.",
    };
  }

  const composeFile = opts.composeFile ?? process.env.PROD_COMPOSE_FILE;
  if (!composeFile) {
    const candidates = findComposeFileCandidates(checkout);
    const hint =
      candidates.length > 0
        ? `Found in ${checkout}: ${candidates.join(", ")}. Pass one via --compose-file.`
        : "Pass --compose-file iac/docker-compose.prod-gpu.yml (or the file this " +
          "host actually runs) explicitly.";
    return {
      error:
        "Refusing to run without an explicit compose file. prod-deploy.sh's own " +
        "default (iac/docker-compose.prod.yml) mismatches a GPU host's running stack " +
        `and can stop Postgres during migrate (real outage 2026-07-14). ${hint}`,
    };
  }

  if (opts.action === "down" && !opts.yes) {
    return {
      error:
        "`down` stops the whole stack, including Postgres — pass --yes to confirm.",
    };
  }

  return { composeFile };
}

/** The skill's manual "pull latest before deploy" step — fails loudly on any divergence. */
async function ffOnlyMergeMain(
  checkout: string,
  capture: boolean | undefined,
): Promise<{ error?: string }> {
  const fetchResult = await exec(["git", "fetch", "origin"], {
    cwd: checkout,
    capture,
  });
  if (!fetchResult.ok) {
    return {
      error: `git fetch origin failed: ${fetchResult.stderr || fetchResult.stdout}`,
    };
  }

  const mergeResult = await exec(["git", "merge", "--ff-only", "origin/main"], {
    cwd: checkout,
    capture,
  });
  return !mergeResult.ok
    ? {
        error:
          "git merge --ff-only origin/main failed — local commits, a force-push, " +
          `or a detached HEAD at ${checkout} diverged from origin/main: ` +
          `${mergeResult.stderr || mergeResult.stdout}`,
      }
    : {};
}

/** Wraps `scripts/prod-deploy.sh`, encoding `renkonos-deploy/SKILL.md`'s guardrails. */
export async function deployCommand(
  opts: DeployOptions,
): Promise<DeployReport> {
  const checkout = resolve(opts.checkout ?? DEFAULT_CHECKOUT);

  const guard = validateDeployGuards(opts, checkout);
  if ("error" in guard) return { ok: false, error: guard.error };

  if (opts.action === "deploy") {
    const merge = await ffOnlyMergeMain(checkout, opts.json);
    if (merge.error) return { ok: false, error: merge.error };
  }

  const deployResult = await exec(
    ["./scripts/prod-deploy.sh", opts.action, ...(opts.args ?? [])],
    {
      cwd: checkout,
      env: { PROD_COMPOSE_FILE: guard.composeFile },
      capture: opts.json,
    },
  );
  if (!deployResult.ok) {
    return {
      ok: false,
      error: `prod-deploy.sh ${opts.action} exited ${deployResult.exitCode}: ${
        deployResult.stderr || deployResult.stdout
      }`,
    };
  }

  if (opts.action !== "deploy") return { ok: true };

  const postVerify = await verifyDeploy(checkout, opts.json);
  return { ok: postVerify.healthOk && postVerify.doctorOk, postVerify };
}
