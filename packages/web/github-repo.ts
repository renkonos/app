import {
  createHttpClient,
  errAsync,
  okAsync,
  type ResultAsync,
} from "@renkonos/core";
import { WebFetchError } from "./errors";
import {
  DEFAULT_MAX_FILE_BYTES,
  isIngestibleRepoFile,
} from "./repo-file-filter";

/**
 * Public GitHub repository enumeration for batch ingestion. Walks a
 * repo's git tree, filters to text/source files, and maps each to its
 * raw.githubusercontent.com URL so the existing per-URL ingestion
 * pipeline can fan out over them. Unauthenticated (public repos only);
 * subject to GitHub's 60 req/hr anonymous limit.
 */

const GITHUB_API = "https://api.github.com";
const RAW_HOST = "https://raw.githubusercontent.com";

/** Default cap on files enumerated; a sweep past this is truncated + logged. */
const DEFAULT_MAX_FILES = 300;

export type RepoFile = { path: string; rawUrl: string; size: number };

export type RepoListing = {
  owner: string;
  repo: string;
  ref: string;
  files: RepoFile[];
  /** Files matching the filters before the maxFiles cap was applied. */
  matched: number;
  /** True when `matched` exceeded `maxFiles` (or GitHub truncated the tree). */
  truncated: boolean;
};

export type RepoEnumerationOptions = {
  /** Branch/tag/SHA; resolved to the repo default branch when omitted. */
  ref?: string;
  maxFiles?: number;
  maxFileBytes?: number;
  fetchImpl?: typeof fetch;
};

type ParsedRepoUrl = {
  owner: string;
  repo: string;
  ref?: string;
  /** Repo-relative directory to scope the listing to (from `/tree/<ref>/<subpath>`). */
  subpath?: string;
};

/**
 * Parses a GitHub repo reference into `{owner, repo, ref?, subpath?}`.
 * Accepts `github.com/owner/repo`, `.../tree/<ref>[/subpath]`, and a bare
 * `owner/repo` shorthand. Returns null for anything else.
 */
export function parseGithubRepoUrl(input: string): ParsedRepoUrl | null {
  const shorthand = input.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (shorthand?.[1] && shorthand[2]) {
    return { owner: shorthand[1], repo: shorthand[2] };
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") {
    return null;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const [owner, rawRepo, kind, ref, ...rest] = segments;
  if (!owner || !rawRepo) return null;
  const repo = rawRepo.replace(/\.git$/, "");
  if (kind !== "tree" || !ref) return { owner, repo };
  // `/tree/<ref>/<subpath>` scopes the listing to that directory.
  const subpath = rest.join("/");
  return { owner, repo, ref, ...(subpath ? { subpath } : {}) };
}

type GithubRepoMeta = { default_branch: string };
type GithubTreeEntry = { path: string; type: string; size?: number };
type GithubTreeResponse = { tree: GithubTreeEntry[]; truncated: boolean };

export function listRepoFiles(
  repoUrl: string,
  options: RepoEnumerationOptions = {},
): ResultAsync<RepoListing, Error> {
  const parsed = parseGithubRepoUrl(repoUrl);
  if (!parsed) {
    return errAsync(
      new WebFetchError("forbidden", `Not a GitHub repository URL: ${repoUrl}`),
    );
  }
  const { owner, repo, subpath } = parsed;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const pathPrefix = subpath ? `${subpath.replace(/\/$/, "")}/` : "";
  const http = createHttpClient({
    baseUrl: GITHUB_API,
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "RenkonOS/0.1.0 (+https://renkonos.ai)",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    timeoutMs: 20_000,
    retry: { retries: 1, retryDelayMs: 400 },
    fetchImpl: options.fetchImpl,
  });

  const explicitRef = options.ref ?? parsed.ref;
  const refAsync: ResultAsync<string, Error> = explicitRef
    ? okAsync(explicitRef)
    : http
        .json<GithubRepoMeta>(`/repos/${owner}/${repo}`)
        .map((meta) => meta.default_branch)
        .mapErr(toRepoError(owner, repo));

  return refAsync.andThen((ref) =>
    http
      .json<GithubTreeResponse>(
        `/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`,
      )
      .mapErr(toRepoError(owner, repo))
      .map((tree): RepoListing => {
        const matches = tree.tree
          .filter((e) => e.type === "blob")
          .filter((e) => !pathPrefix || e.path.startsWith(pathPrefix))
          .filter((e) =>
            isIngestibleRepoFile(e.path, e.size ?? 0, maxFileBytes),
          )
          .map((e) => toRepoFile(owner, repo, ref, e));
        return {
          owner,
          repo,
          ref,
          files: matches.slice(0, maxFiles),
          matched: matches.length,
          truncated: tree.truncated || matches.length > maxFiles,
        };
      }),
  );
}

const toRepoFile = (
  owner: string,
  repo: string,
  ref: string,
  entry: GithubTreeEntry,
): RepoFile => ({
  path: entry.path,
  size: entry.size ?? 0,
  rawUrl: `${RAW_HOST}/${owner}/${repo}/${ref}/${entry.path}`,
});

const toRepoError =
  (owner: string, repo: string) =>
  (error: Error): WebFetchError =>
    new WebFetchError(
      "fetch_failed",
      `GitHub repo enumeration failed for ${owner}/${repo}: ${error.message}`,
      { retryable: true, cause: error },
    );
