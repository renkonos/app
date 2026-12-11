import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { uploadsDir } from "@renkonos/core/uploads";

/** Best-effort delete of a staged file (already-gone is not an error). */
export async function deleteStagedUpload(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // file already removed (success cleanup raced the sweep) — fine
  }
}

/**
 * Best-effort orphan sweep: removes staged files older than `ttlMs` — uploads
 * whose job failed terminally or never ran (server crash between stage and
 * enqueue). Successful jobs delete their own file immediately.
 */
export async function sweepOrphanUploads(ttlMs: number): Promise<number> {
  const dir = uploadsDir();
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return 0; // uploads dir not created yet
  }
  const cutoff = Date.now() - ttlMs;
  let removed = 0;
  for (const name of entries) {
    const path = join(dir, name);
    try {
      const info = await stat(path);
      if (info.isFile() && info.mtimeMs < cutoff) {
        await unlink(path);
        removed += 1;
      }
    } catch {
      // concurrent removal / transient stat error — skip
    }
  }
  return removed;
}
