import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let home: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "renkonos-uploads-"));
  process.env.RENKONOS_HOME = home;
});

afterAll(() => {
  process.env.RENKONOS_HOME = undefined;
});

// Imported after env is set so uploadsDir() resolves into the temp home.
const { uploadsDir } = await import("@renkonos/core/uploads");
const { deleteStagedUpload, sweepOrphanUploads } = await import(
  "./upload-staging"
);

describe("deleteStagedUpload", () => {
  test("delete removes the file and tolerates already-gone", async () => {
    const path = join(home, "gone.bin");
    await writeFile(path, "x");
    await deleteStagedUpload(path);
    await deleteStagedUpload(path); // second call must not throw
    let thrown = false;
    try {
      await stat(path);
    } catch {
      thrown = true;
    }
    expect(thrown).toBe(true);
  });
});

describe("sweepOrphanUploads", () => {
  test("removes files older than the TTL, keeps fresh ones", async () => {
    const dir = uploadsDir();
    await mkdir(dir, { recursive: true });
    const oldFile = join(dir, "old.bin");
    const freshFile = join(dir, "fresh.bin");
    await writeFile(oldFile, "old");
    await writeFile(freshFile, "fresh");
    // Backdate the old file two hours.
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(oldFile, twoHoursAgo, twoHoursAgo);

    const removed = await sweepOrphanUploads(60 * 60 * 1000); // 1h TTL
    expect(removed).toBe(1);
    const remaining = await readdir(dir);
    expect(remaining).toContain("fresh.bin");
    expect(remaining).not.toContain("old.bin");
  });

  test("returns 0 when the uploads dir is absent", async () => {
    process.env.RENKONOS_HOME = join(home, "does-not-exist");
    expect(await sweepOrphanUploads(1000)).toBe(0);
    process.env.RENKONOS_HOME = home;
  });
});
