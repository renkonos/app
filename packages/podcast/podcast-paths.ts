import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { renkonosHome } from "@renkonos/core/uploads";

/** Directory finished episodes are written to, alongside `uploads/`/`originals/`. */
export const podcastsDir = (): string => join(renkonosHome(), "podcasts");

/** Absolute `.mp3` path for one run, keyed by an opaque run id. */
export const podcastOutputPath = (runId: string): string =>
  join(podcastsDir(), `${runId}.mp3`);

/** Ensures `podcastsDir()` exists before a run writes into it. */
export async function ensurePodcastsDir(): Promise<string> {
  const dir = podcastsDir();
  await mkdir(dir, { recursive: true });
  return dir;
}
