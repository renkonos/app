/**
 * Content fingerprints for RenkonOS images (working tree, incl. uncommitted).
 * Same input roots Tilt custom_build watches — rebuild only when these change.
 *
 * Uses `git hash-object` so stamped labels stay stable across the prior bash
 * implementation.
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

async function gitHashObject(payload: string | Uint8Array): Promise<string> {
  const proc = Bun.spawn(["git", "hash-object", "--stdin"], {
    cwd: repoRoot,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(payload);
  proc.stdin.end();
  const out = await new Response(proc.stdout).text();
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`git hash-object --stdin failed (${code}): ${err}`);
  }
  return out.trim();
}

async function gitHashFile(path: string): Promise<string> {
  const result = await $`git hash-object ${path}`.cwd(repoRoot).quiet();
  if (result.exitCode !== 0) {
    throw new Error(
      `git hash-object ${path} failed: ${result.stderr.toString()}`,
    );
  }
  return result.stdout.toString().trim();
}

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
  return gitHashObject(buf);
}
