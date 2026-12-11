import { okAsync, ResultAsync } from "@onrails/result";
import {
  jobModelFields,
  type ResolvedIngestionModels,
} from "@renkonos/ingestion";
import {
  type GithubHttpFileRef,
  type GithubHttpListingRef,
  githubHttpFileJobFields,
  listRepoFiles,
} from "@renkonos/web";
import { z } from "zod";
import { preflightIngestionModels } from "./preflight-models";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactIngestRepoDescription =
  "Ingest part of a public GitHub repo over HTTP: enumerate text/source " +
  "files (optionally scoped to a `/tree/<ref>/<subpath>` directory) and queue " +
  "each for web ingestion. Best for a subdirectory or a handful of files — " +
  "it's rate-limited (60 req/hr, one request per file). For a whole " +
  "repository prefer artifact_ingest_git_repo, which clones instead.";

export const artifactIngestRepoInput = z.object({
  repoUrl: z
    .string()
    .describe("Public GitHub repo: a github.com URL or `owner/repo`."),
  ref: z
    .string()
    .optional()
    .describe("Branch, tag, or SHA. Defaults to the repo's default branch."),
  maxFiles: z
    .number()
    .int()
    .positive()
    .max(1000)
    .optional()
    .describe("Cap on files ingested (default 300). Excess is reported."),
  extractGraph: z
    .boolean()
    .optional()
    .describe("Extract entities and relations from each file."),
});

export type ArtifactIngestRepoInput = z.infer<typeof artifactIngestRepoInput>;

export const artifactIngestRepoOutput = z.object({
  owner: z.string(),
  repo: z.string(),
  ref: z.string(),
  /** Files successfully queued for ingestion (one async job each). */
  enqueued: z.number().int().nonnegative(),
  /** Files whose enqueue failed; their jobs were not created. */
  failed: z.number().int().nonnegative(),
  /** Files matching the filters before the maxFiles cap. */
  matched: z.number().int().nonnegative(),
  /** True when matched exceeded maxFiles (or GitHub truncated the tree). */
  truncated: z.boolean(),
  /** Repo-relative paths successfully queued. */
  files: z.array(z.string()),
  /** Per-file enqueue failures, so partial success is observable. */
  failures: z.array(z.object({ path: z.string(), error: z.string() })),
});

export type ArtifactIngestRepoOutput = z.infer<typeof artifactIngestRepoOutput>;

type EnqueueOutcome =
  | { ok: true; path: string }
  | { ok: false; path: string; error: string };

type ListRepoFiles = typeof listRepoFiles;

/** Optional seams for tests — avoid process-wide `mock.module`. */
export type ArtifactIngestRepoDeps = {
  listRepoFiles?: ListRepoFiles;
};

const webFileJobInput = (
  listing: GithubHttpListingRef,
  file: GithubHttpFileRef,
  models: ResolvedIngestionModels,
  extractGraph: boolean,
) => ({
  kind: "web" as const,
  ...githubHttpFileJobFields(listing, file),
  ...jobModelFields(models),
  extractGraph,
});

/**
 * Enumerate a public repo's files and queue a web-ingestion job per file.
 * Models are preflighted once and applied to every job. Enqueue-only —
 * a repo can be hundreds of files, so we don't await terminal state the
 * way single-artifact ingest does; the worker drains the queue.
 *
 * Each enqueue is settled independently: a single failure no longer rejects
 * the whole batch (which would orphan the jobs already queued and report a
 * misleading total failure). Successes and failures are partitioned and both
 * reported back to the caller.
 */
export function executeArtifactIngestRepo(
  args: ArtifactIngestRepoInput,
  services: AgentToolServices,
  ctx: ToolCtx,
  deps: ArtifactIngestRepoDeps = {},
): ResultAsync<ArtifactIngestRepoOutput, Error> {
  const extractGraph = Boolean(args.extractGraph);
  const listFiles = deps.listRepoFiles ?? listRepoFiles;
  return listFiles(args.repoUrl, {
    ref: args.ref,
    maxFiles: args.maxFiles,
  }).andThen((listing) =>
    preflightIngestionModels(services, ctx, { extractGraph }).andThen(
      (models) =>
        ResultAsync.combine(
          listing.files.map(
            (file): ResultAsync<EnqueueOutcome, never> =>
              services.ingestionJobRepo
                .enqueue({
                  workspaceId: ctx.workspaceId,
                  input: webFileJobInput(listing, file, models, extractGraph),
                })
                .map((): EnqueueOutcome => ({ ok: true, path: file.path }))
                .orElse((error) =>
                  okAsync<EnqueueOutcome>({
                    ok: false,
                    path: file.path,
                    error: error.message,
                  }),
                ),
          ),
        ).map((outcomes) => {
          const enqueued = outcomes.filter((o) => o.ok).map((o) => o.path);
          const failures = outcomes
            .filter((o): o is Extract<EnqueueOutcome, { ok: false }> => !o.ok)
            .map((o) => ({ path: o.path, error: o.error }));
          return {
            owner: listing.owner,
            repo: listing.repo,
            ref: listing.ref,
            enqueued: enqueued.length,
            failed: failures.length,
            matched: listing.matched,
            truncated: listing.truncated,
            files: enqueued,
            failures,
          };
        }),
    ),
  );
}

export const artifactIngestRepo = defineTool({
  name: "artifact_ingest_repo",
  description: artifactIngestRepoDescription,
  input: artifactIngestRepoInput,
  output: artifactIngestRepoOutput,
  writes: true,
  mutating: true,
  openWorld: true,
  execute: executeArtifactIngestRepo,
});
