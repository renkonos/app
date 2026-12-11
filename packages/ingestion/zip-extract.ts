import { readFile } from "node:fs/promises";
import { excludedByGlobs, type ResultAsync, tryAsync } from "@renkonos/core";
import { MAX_UPLOAD_BYTES, uploadStagingPath } from "@renkonos/core/uploads";
import { isIngestibleBundleEntry } from "@renkonos/web";
import { type UnzipFileInfo, unzipSync } from "fflate";
import { deleteStagedUpload } from "./upload-staging";

/** Default cap on entries collected from an archive. */
const DEFAULT_MAX_FILES = 500;
/** Cumulative decompressed-bytes ceiling — bounds a decompression bomb even
 * if a single entry's declared size passes the per-file cap. */
const DEFAULT_MAX_TOTAL_BYTES = 500 * 1024 * 1024;

export type ZippedEntry = {
  path: string;
  stagedPath: string;
  byteSize: number;
};

export type ZipExtractResult = {
  files: ZippedEntry[];
  /** Entries eligible before the maxFiles/byte-cap were applied. */
  matched: number;
  truncated: boolean;
  /** Entries rejected for zip-slip or decompression-bomb reasons. */
  rejected: number;
};

export type ZipExtractOptions = {
  maxFiles?: number;
  /** Per-entry decompressed-byte cap. Defaults to the normal upload cap. */
  maxFileBytes?: number;
  maxTotalBytes?: number;
  excludeGlobs?: string[];
};

/**
 * Rejects zip-slip attempts (absolute paths, `..` traversal, Windows drive
 * letters/backslashes) and directory entries. Returns the normalized
 * relative path, or `null` if the entry name is a directory or unsafe.
 */
function normalizeZipEntryName(name: string): string | null {
  if (name.endsWith("/")) return null;
  if (name.startsWith("/") || name.includes("\\")) return null;
  if (/^[a-zA-Z]:/.test(name)) return null;
  if (name.split("/").some((segment) => segment === "..")) return null;
  return name;
}

/**
 * Extracts a staged `.zip` archive to raw-byte temp files, one per valid
 * entry, mirroring `cloneAndCollect`'s expander shape except entries are
 * kept as bytes (not read as UTF-8 text) since the upload pipeline must
 * support binary formats like PDF. Guards against zip-slip path traversal
 * and decompression bombs by rejecting entries via `unzipSync`'s filter
 * hook *before* they're inflated — the filter sees each entry's
 * archive-declared size but nothing is decompressed unless it's accepted.
 */
export const extractZip = (
  archivePath: string,
  options: ZipExtractOptions = {},
): ResultAsync<ZipExtractResult, Error> =>
  tryAsync(runExtract(archivePath, options));

async function runExtract(
  archivePath: string,
  options: ZipExtractOptions,
): Promise<ZipExtractResult> {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_UPLOAD_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

  const buffer = await readFile(archivePath);

  let matched = 0;
  let accepted = 0;
  let rejected = 0;
  let runningTotal = 0;

  const unzipped = unzipSync(new Uint8Array(buffer), {
    filter: (file: UnzipFileInfo) => {
      const path = normalizeZipEntryName(file.name);
      if (path === null) {
        if (!file.name.endsWith("/")) rejected += 1; // real traversal attempt, not a plain dir entry
        return false;
      }
      if (excludedByGlobs(path, options.excludeGlobs)) return false;
      if (!isIngestibleBundleEntry(path, file.originalSize, maxFileBytes)) {
        return false;
      }
      matched += 1;
      if (runningTotal + file.originalSize > maxTotalBytes) {
        rejected += 1;
        return false;
      }
      if (accepted >= maxFiles) return false;
      runningTotal += file.originalSize;
      accepted += 1;
      return true;
    },
  });

  const staged: ZippedEntry[] = [];
  try {
    for (const [name, bytes] of Object.entries(unzipped)) {
      const path = normalizeZipEntryName(name);
      if (path === null) continue;
      const stagedPath = uploadStagingPath(crypto.randomUUID());
      await Bun.write(stagedPath, bytes);
      staged.push({ path, stagedPath, byteSize: bytes.byteLength });
    }
  } catch (err) {
    await Promise.all(
      staged.map((entry) => deleteStagedUpload(entry.stagedPath)),
    );
    throw err;
  }

  return {
    files: staged,
    matched,
    truncated: matched > staged.length,
    rejected,
  };
}
