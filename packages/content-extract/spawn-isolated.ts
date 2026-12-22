import { constants } from "node:fs";
import { access } from "node:fs/promises";

export type IsolatedSpawnPlan = {
  argv: string[];
};

export type SpawnedChildOutput = {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

type SpawnedChild = Bun.Subprocess<"ignore", "pipe", "pipe">;

/**
 * Await a piped child without deadlocking on large stdout. Draining must start
 * before `exited` — otherwise a chatty child blocks once the pipe buffer fills.
 */
export async function awaitSpawnedChild(
  proc: SpawnedChild,
  timeoutMs: number,
): Promise<SpawnedChildOutput> {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);

  const stdoutPromise = new Response(proc.stdout).text();
  const stderrPromise = new Response(proc.stderr).text();

  let exitCode: number;
  try {
    exitCode = await proc.exited;
  } finally {
    clearTimeout(timer);
  }

  if (timedOut) {
    // Streams are already locked by `new Response(...).text()` above; swallow
    // any rejection once the killed child closes its pipes.
    void stdoutPromise.catch(() => {});
    void stderrPromise.catch(() => {});
    return { exitCode, stdout: "", stderr: "", timedOut: true };
  }

  const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
  return { exitCode, stdout, stderr, timedOut: false };
}

let systemdRunCached: boolean | undefined;

/**
 * True when the current user's systemd session daemon is active, meaning
 * `systemd-run --user` can create transient scopes. Checks the user runtime
 * directory rather than the system daemon socket — the system daemon existing
 * does not imply the user session daemon is running (e.g. Docker, rootless
 * containers, SSH without PAM lingering).
 */
export async function hasSystemdRun(): Promise<boolean> {
  if (systemdRunCached !== undefined) return systemdRunCached;
  try {
    const uid = process.getuid?.();
    if (uid === undefined) {
      systemdRunCached = false;
    } else {
      await access(`/run/user/${uid}/systemd`, constants.R_OK);
      systemdRunCached = true;
    }
  } catch {
    systemdRunCached = false;
  }
  return systemdRunCached;
}

/** Read optional cgroup cap from `RENKONOS_ISOLATED_MEMORY_MB`. */
export function readIsolatedMemoryMb(): number | undefined {
  const raw = process.env.RENKONOS_ISOLATED_MEMORY_MB;
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * A compiled binary has no CLI files on disk, so it restarts itself: its
 * prelude (`scripts/compiled-prelude.ts`) runs the CLI that argv names.
 */
const isolatedRuntime = (): string =>
  Bun.isStandaloneExecutable ? process.execPath : "bun";

/**
 * Build argv for an isolated Bun child. When `RENKONOS_ISOLATED_MEMORY_MB` is
 * set and user systemd is present, wrap with `systemd-run --scope -p
 * MemoryMax=…M`. `ulimit -v` / `prlimit --as` break Bun startup on Linux, so
 * we do not use them.
 */
export const planIsolatedBunSpawn = async (
  bunArgs: string[],
  memoryMb = readIsolatedMemoryMb(),
): Promise<IsolatedSpawnPlan> =>
  memoryMb && (await hasSystemdRun())
    ? {
        argv: [
          "systemd-run",
          "--user",
          "--scope",
          "--quiet",
          "-p",
          `MemoryMax=${memoryMb}M`,
          isolatedRuntime(),
          ...bunArgs,
        ],
      }
    : { argv: [isolatedRuntime(), ...bunArgs] };
