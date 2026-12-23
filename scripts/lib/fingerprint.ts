/**
 * Content fingerprints for RenkonOS images (working tree, incl. uncommitted).
 * Rebuild only when these input roots change.
 *
 * Hashes files as git blobs so stamped labels stay stable across the prior
 * bash and `git hash-object` implementations.
 */

import { statSync } from "node:fs";
import { $ } from "bun";
import { repoRoot } from "./path";

export const APP_IMAGE_PATHS = [
  "apps",
  "packages",
  "package.json",
  "bun.lock",
  "dagger",
  ".bun-version",
] as const;

export type ImageFingerprintKind = "app" | "sidecar";

export function pathsForFingerprint(
  kind: ImageFingerprintKind,
  sidecarDir?: string,
): string[] {
  if (kind === "app") return [...APP_IMAGE_PATHS];
  if (!sidecarDir) {
    throw new Error(
      "sidecar fingerprint needs a service dir (e.g. extraction-sidecar)",
    );
  }
  return [
    `services/${sidecarDir}`,
    "services/sidecar-common",
    "dagger",
    ".bun-version",
  ];
}

/**
 * Git blob id: SHA-1 over `blob <size>\0` + bytes. Equals `git hash-object`
 * because `.gitattributes` sets no content filter (eol, ident, LFS).
 */
export const gitBlobHash = (payload: Uint8Array): string =>
  new Bun.CryptoHasher("sha1")
    .update(`blob ${payload.byteLength}\0`)
    .update(payload)
    .digest("hex");

/** Follows symlinks, as `git hash-object <path>` does. */
const gitHashFile = async (path: string): Promise<string> =>
  gitBlobHash(await Bun.file(`${repoRoot}/${path}`).bytes());

async function listGitFiles(path: string): Promise<string[]> {
  const result =
    await $`git ls-files -z --cached --others --exclude-standard -- ${path}`
      .cwd(repoRoot)
      .quiet()
      .nothrow();
  if (result.exitCode !== 0) return [];
  return result.stdout
    .toString()
    .split("\0")
    .filter(Boolean)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Fingerprint the working tree for an image kind. Matches the former bash
 * stream format: kind line + `file:<path>\0` + git blob hash per file.
 */
export async function imageFingerprint(
  kind: ImageFingerprintKind,
  sidecarDir?: string,
): Promise<string> {
  const paths = pathsForFingerprint(kind, sidecarDir);
  const parts: Uint8Array[] = [];
  const enc = new TextEncoder();
  const push = (s: string) => parts.push(enc.encode(s));

  push(`kind:${kind}\n`);

  for (const p of paths) {
    let st: ReturnType<typeof statSync> | null = null;
    try {
      st = statSync(`${repoRoot}/${p}`);
    } catch {
      st = null;
    }

    if (st?.isFile()) {
      push(`file:${p}\0`);
      push(`${await gitHashFile(p)}\n`);
    } else if (st?.isDirectory()) {
      for (const f of await listGitFiles(p)) {
        try {
          if (!statSync(`${repoRoot}/${f}`).isFile()) continue;
        } catch {
          continue;
        }
        push(`file:${f}\0`);
        push(`${await gitHashFile(f)}\n`);
      }
    } else {
      push(`missing:${p}\n`);
    }
  }

  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    buf.set(p, offset);
    offset += p.byteLength;
  }
  return gitBlobHash(buf);
}
