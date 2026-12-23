import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { excludedByGlobs, type ResultAsync, tryAsync } from "@renkonos/core";
import {
  DEFAULT_MAX_FILE_BYTES,
  isIngestibleRepoFile,
  parseGithubRepoUrl,
} from "@renkonos/web";
import { parseEventDate } from "./occurred-at";

/** Default cap on files collected from a clone. */
const DEFAULT_MAX_FILES = 500;
/** Hard ceiling on the clone + walk before we give up. */
const DEFAULT_TIMEOUT_MS = 120_000;

export type ClonedFile = { path: string; content: string };

export type CloneResult = {
  owner: string;
  repo: string;
  ref: string;
  files: ClonedFile[];
  /** Files matching the filters before the maxFiles cap. */
  matched: number;
  truncated: boolean;
  /**
   * Author date of the cloned commit, as event time for the files it
   * contains (issue #250). The clone is `--depth 1`, so this is HEAD's date
   * rather than a per-file last-touched date — per-file dates would need the
   * full history. Null if `git log` didn't yield a usable date.
   */
  committedAt: Date | null;
};

export type CloneOptions = {
  ref?: string;
  maxFiles?: number;
  maxFileBytes?: number;
  timeoutMs?: number;
  excludeGlobs?: string[];
};

/** Run a git subprocess in `cwd` with a minimal env + timeout; resolve stdout. */
async function runGit(
  args: string[],
  cwd: string | undefined,
  timeoutMs: number,
): Promise<string> {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    // No DB/network creds reach the subprocess; PATH only so `git` resolves.
    env: { PATH: process.env.PATH ?? "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  let exitCode: number;
  try {
    exitCode = await proc.exited;
  } finally {
    clearTimeout(timer);
  }
  if (exitCode !== 0) {
    const stderr = await new Response(proc.stderr).text();
    throw new Error(
      `git ${args[0]} failed (${exitCode}): ${stderr.slice(0, 300)}`,
    );
  }
  return new Response(proc.stdout).text();
}

/**
 * Clone a public GitHub repo shallow into a throwaway temp dir, list its
 * tracked files (so `.gitignore` + `.git` are honoured for free), filter
 * to ingestible text/source files, and read their contents. The temp dir
 * is always removed. The clone URL is rebuilt from the parsed owner/repo
 * (never the raw user string) so a hostile value can't inject git args.
 */
export const cloneAndCollect = (
  repoUrl: string,
  options: CloneOptions = {},
): ResultAsync<CloneResult, Error> => tryAsync(runClone(repoUrl, options));

async function collectTrackedFiles(
  dir: string,
  tracked: string[],
  options: CloneOptions,
  maxFiles: number,
  maxFileBytes: number,
): Promise<{ files: ClonedFile[]; matched: number }> {
  const files: ClonedFile[] = [];
  let matched = 0;
  for (const path of tracked) {
    if (excludedByGlobs(path, options.excludeGlobs)) continue;
    const info = await stat(join(dir, path)).catch(() => null);
    if (!info || !isIngestibleRepoFile(path, info.size, maxFileBytes)) {
      continue;
    }
    matched += 1;
    if (files.length >= maxFiles) continue;
    // Not Bun.file: .text() drops a UTF-8 BOM, which changes the content hash.
    const content = await readFile(join(dir, path), "utf-8").catch(() => null);
    if (content !== null) files.push({ path, content });
  }
  return { files, matched };
}

/**
 * Author date of the cloned HEAD commit — event time for the files in it
 * (issue #250). Best-effort: a repo state where `git log` fails is still a
 * usable clone, just one with no event time.
 */
async function headAuthorDate(
  dir: string,
  timeoutMs: number,
): Promise<Date | null> {
  const stdout = await runGit(
    ["log", "-1", "--format=%aI"],
    dir,
    timeoutMs,
  ).catch(() => "");
  return parseEventDate(stdout.trim());
}

async function runClone(
  repoUrl: string,
  options: CloneOptions,
): Promise<CloneResult> {
  const parsed = parseGithubRepoUrl(repoUrl);
  if (!parsed) throw new Error(`Not a GitHub repository URL: ${repoUrl}`);
  const { owner, repo } = parsed;
  const ref = options.ref ?? parsed.ref;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cloneUrl = `https://github.com/${owner}/${repo}.git`;

  const dir = await mkdtemp(join(tmpdir(), "renkonos-gitclone-"));
  try {
    await runGit(
      [
        "clone",
        "--depth",
        "1",
        "--single-branch",
        ...(ref ? ["--branch", ref] : []),
        cloneUrl,
        dir,
      ],
      undefined,
      timeoutMs,
    );
    const resolvedRef = (
      await runGit(["rev-parse", "--abbrev-ref", "HEAD"], dir, timeoutMs)
    ).trim();
    const committedAt = await headAuthorDate(dir, timeoutMs);
    const tracked = (await runGit(["ls-files"], dir, timeoutMs))
      .split("\n")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    const { files, matched } = await collectTrackedFiles(
      dir,
      tracked,
      options,
      maxFiles,
      maxFileBytes,
    );
    return {
      owner,
      repo,
      ref: ref ?? resolvedRef,
      files,
      matched,
      truncated: matched > files.length,
      committedAt,
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
