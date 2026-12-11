/**
 * Small Docker CLI helpers for hygiene + image fingerprint labels.
 */
import { $ } from "bun";
import { repoRoot } from "./path";

export const FINGERPRINT_LABEL = "renkonos.fingerprint";

export async function dockerReachable(): Promise<boolean> {
  const result = await $`docker info`.quiet().nothrow();
  return result.exitCode === 0;
}

export async function imageExists(ref: string): Promise<boolean> {
  const result = await $`docker image inspect ${ref}`.quiet().nothrow();
  return result.exitCode === 0;
}

export async function imageLabel(
  ref: string,
  key: string,
): Promise<string | null> {
  if (!(await imageExists(ref))) return null;
  const format = `{{index .Config.Labels "${key}"}}`;
  const proc = Bun.spawn(
    ["docker", "image", "inspect", ref, "--format", format],
    { cwd: repoRoot, stdout: "pipe", stderr: "pipe" },
  );
  const out = (await new Response(proc.stdout).text()).trim();
  const code = await proc.exited;
  if (code !== 0) return null;
  if (!out || out === "<no value>") return null;
  return out;
}

export async function countDanglingImages(): Promise<number> {
  const result = await $`docker images -f dangling=true -q`.quiet().nothrow();
  return result.exitCode !== 0
    ? 0
    : result.stdout
        .toString()
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean).length;
}

export async function countTiltTags(): Promise<number> {
  const result = await $`docker images --format {{.Repository}}:{{.Tag}}`
    .quiet()
    .nothrow();
  return result.exitCode !== 0
    ? 0
    : result.stdout
        .toString()
        .split("\n")
        .filter((line) => /:(tilt-|tilt-build-)/.test(line)).length;
}

/** Parse reclaimable percent from a `docker system df` Images row. */
export function parseImagesReclaimPercent(dfOutput: string): number {
  const line = dfOutput.split("\n").find((l) => l.startsWith("Images"));
  if (!line) return 0;
  const match = line.match(/\((\d+)%\)/);
  return match ? Number(match[1]) : 0;
}

export async function imagesReclaimPercent(): Promise<number> {
  const result = await $`docker system df`.quiet().nothrow();
  return result.exitCode !== 0
    ? 0
    : parseImagesReclaimPercent(result.stdout.toString());
}

export type StaleImageSignal = {
  dangling: number;
  tiltTags: number;
  reclaimPercent: number;
};

export type StaleThresholds = {
  minTiltTags: number;
  minReclaimPercent: number;
};

export const DEFAULT_STALE_THRESHOLDS: StaleThresholds = {
  minTiltTags: 5,
  minReclaimPercent: 50,
};

/** Human reasons why Docker image hygiene looks stale. Empty = clean. */
export function staleImageReasons(
  signal: StaleImageSignal,
  thresholds: StaleThresholds = DEFAULT_STALE_THRESHOLDS,
): string[] {
  const reasons: string[] = [];
  if (signal.dangling > 0) {
    reasons.push(`${signal.dangling} dangling image(s)`);
  }
  if (signal.tiltTags >= thresholds.minTiltTags) {
    reasons.push(`${signal.tiltTags} tilt-* tags`);
  }
  if (signal.reclaimPercent >= thresholds.minReclaimPercent) {
    reasons.push(`images ${signal.reclaimPercent}% reclaimable`);
  }
  return reasons;
}

export type PruneOpts = {
  deepClean?: boolean;
  noDown?: boolean;
};

/** Run standard / deep Docker hygiene. Swallows prune failures like the shell script. */
export async function pruneDocker(opts: PruneOpts = {}): Promise<void> {
  const deep = opts.deepClean === true;
  const noDown = opts.noDown === true;

  console.log("🧹 RenkonOS Docker Hygiene & Prune");
  console.log("----------------------------------");

  if (!noDown) {
    console.log("1. Stopping active stack & removing orphan containers...");
    await $`docker compose down --remove-orphans`
      .cwd(repoRoot)
      .quiet()
      .nothrow();
  } else {
    console.log("1. Leaving compose stack running (--no-down)");
  }

  console.log("2. Pruning stopped containers...");
  await $`docker container prune -f`.quiet().nothrow();

  console.log("3. Pruning dangling images...");
  if (deep) {
    console.log("   [Deep Clean] Pruning all unused images...");
    await $`docker image prune -a -f`.quiet().nothrow();
  } else {
    await $`docker image prune -f`.quiet().nothrow();
  }

  console.log("4. Pruning Dagger & Docker build cache...");
  if (deep) {
    console.log("   [Deep Clean] Pruning all build cache...");
    await $`docker builder prune -a -f`.quiet().nothrow();
  } else {
    await $`docker builder prune -f`.quiet().nothrow();
  }

  console.log("");
  console.log("✨ Docker hygiene complete!");
}

/** Stamp `renkonos.fingerprint` via a thin FROM-layer rebuild. */
export async function stampImageFingerprint(
  ref: string,
  fingerprint: string,
): Promise<void> {
  const dockerfile = `FROM ${ref}\n`;
  const proc = Bun.spawn(
    [
      "docker",
      "build",
      "--label",
      `${FINGERPRINT_LABEL}=${fingerprint}`,
      "-t",
      ref,
      "-",
    ],
    {
      cwd: repoRoot,
      stdin: new Blob([dockerfile]),
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`docker build stamp failed (${code}) for ${ref}`);
  }
}
