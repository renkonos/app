#!/usr/bin/env bun
/**
 * Ensure renkonos-app:latest is present; optionally rebuild when the tree
 * fingerprint drifts from the image label.
 *
 * Usage:
 *   bun run scripts/ensure-dev-image.ts
 *   bun run scripts/ensure-dev-image.ts --rebuild-if-stale
 *   bun run scripts/ensure-dev-image.ts --force
 *
 * Env: RENKONOS_REBUILD_IF_STALE=1, RENKONOS_FORCE_IMAGE_BUILD=1, EXPECTED_REF
 */
import {
  FINGERPRINT_LABEL,
  imageExists,
  imageLabel,
  stampImageFingerprint,
} from "./lib/docker";
import { imageFingerprint } from "./lib/fingerprint";
import { repoRoot } from "./lib/path";

type EnsureFlags = {
  force: boolean;
  rebuildIfStale: boolean;
};

type BuildPlan = { needsBuild: true; reason: string } | { needsBuild: false };

type DecideBuildPlanOpts = {
  force: boolean;
  rebuildIfStale: boolean;
  exists: boolean;
  current: string | null;
  fp: string;
};

function parseFlags(argv: string[]): EnsureFlags {
  let force = process.env.RENKONOS_FORCE_IMAGE_BUILD === "1";
  let rebuildIfStale = process.env.RENKONOS_REBUILD_IF_STALE === "1";
  for (const arg of argv) {
    if (arg === "--force" || arg === "-f") force = true;
    if (arg === "--rebuild-if-stale" || arg === "-r") rebuildIfStale = true;
  }
  return { force, rebuildIfStale };
}

function decideBuildPlan(opts: DecideBuildPlanOpts): BuildPlan {
  if (opts.force) return { needsBuild: true, reason: "forced rebuild" };
  if (!opts.exists) return { needsBuild: true, reason: "image missing" };
  if (opts.rebuildIfStale) {
    return opts.current === null
      ? { needsBuild: true, reason: "no fingerprint label" }
      : {
          needsBuild: true,
          reason: `fingerprint stale (image ${opts.current.slice(0, 12)}… ≠ tree ${opts.fp.slice(0, 12)}…)`,
        };
  }
  return { needsBuild: false };
}

async function runDaggerDevBuild(ref: string): Promise<number> {
  const proc = Bun.spawn(["bash", "scripts/dagger-dev-build.sh"], {
    cwd: repoRoot,
    env: { ...process.env, EXPECTED_REF: ref },
    stdout: "inherit",
    stderr: "inherit",
  });
  return proc.exited;
}

const flags = parseFlags(process.argv.slice(2));
const ref = process.env.EXPECTED_REF ?? "renkonos-app:latest";
const fp = await imageFingerprint("app");
const exists = await imageExists(ref);
const current = exists ? await imageLabel(ref, FINGERPRINT_LABEL) : null;
const fresh = exists && current !== null && current === fp;

if (!flags.force && fresh) {
  console.log(`${ref} up to date (fingerprint ${fp.slice(0, 12)}…)`);
  process.exit(0);
}

const plan = decideBuildPlan({
  force: flags.force,
  rebuildIfStale: flags.rebuildIfStale,
  exists,
  current,
  fp,
});

if (!plan.needsBuild) {
  if (current === null) {
    console.log(`${ref} present but unlabelled — using as-is`);
  } else {
    console.log(
      `${ref} stale (image ${current.slice(0, 12)}… ≠ tree ${fp.slice(0, 12)}…) — using as-is`,
    );
  }
  console.log("   Rebuild on drift: just build-app");
  process.exit(0);
}

console.log(`${ref} — ${plan.reason}; building via Dagger…`);
const code = await runDaggerDevBuild(ref);
if (code !== 0) process.exit(code);

await stampImageFingerprint(ref, fp);
console.log(`${ref} stamped fingerprint ${fp.slice(0, 12)}…`);
