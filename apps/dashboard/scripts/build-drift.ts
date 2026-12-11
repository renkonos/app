/**
 * Detects a rebuilt `dist/` under a running `serve.ts`.
 *
 * The server imports `dist/server/server.js` once, so a later `bun run build`
 * leaves it rendering HTML that references client chunks which no longer
 * exist — pages 404 their JS and never hydrate. Instead of serving that
 * silently, the server exits once the new build has settled and lets its
 * supervisor (launchd `KeepAlive`, systemd `Restart=always`) start it fresh.
 */

export type DriftVerdict = "unchanged" | "settling" | "rebuilt";

/** Stamp of the build entry; `null` while it is missing (mid-build). */
export type BuildStamp = number | null;

/**
 * `rebuilt` only once the stamp differs from boot AND matched the previous
 * poll, so a build still writing files is never picked up half-done.
 */
export const driftVerdict = (
  boot: BuildStamp,
  previous: BuildStamp,
  current: BuildStamp,
): DriftVerdict => {
  if (current === boot) return "unchanged";
  if (current === null || current !== previous) return "settling";
  return "rebuilt";
};

const readStamp = async (path: string): Promise<BuildStamp> => {
  const file = Bun.file(path);
  return (await file.exists()) ? file.lastModified : null;
};

type WatchBuildOptions = {
  readonly entry: string;
  readonly intervalMs?: number;
  readonly onRebuilt: () => void;
};

/** Polls rather than `fs.watch`: Vite empties `dist/` on build, which
 * silently orphans directory watchers. */
export const watchBuild = async ({
  entry,
  intervalMs = 2000,
  onRebuilt,
}: WatchBuildOptions): Promise<void> => {
  const boot = await readStamp(entry);
  let previous = boot;
  setInterval(async () => {
    const current = await readStamp(entry);
    if (driftVerdict(boot, previous, current) === "rebuilt") onRebuilt();
    previous = current;
  }, intervalMs);
};
