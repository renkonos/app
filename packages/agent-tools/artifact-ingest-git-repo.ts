import type { ResultAsync } from "@onrails/result";
import { jobModelFields } from "@renkonos/ingestion";
import { z } from "zod";
import { preflightIngestionModels } from "./preflight-models";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactIngestGitRepoDescription =
  "Ingest a whole public GitHub repository by cloning it. Queues one " +
  "expander job that shallow-clones the repo, walks its tracked files, and " +
  "ingests each text/source file as an artifact. Returns immediately with " +
  "the job id; cloning + ingestion run asynchronously. Prefer this over " +
  "artifact_ingest_repo for whole repositories (no per-file rate limit).";

export const artifactIngestGitRepoInput = z.object({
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
    .max(2000)
    .optional()
    .describe("Cap on files ingested (default 500)."),
  excludeGlobs: z
    .array(z.string())
    .optional()
    .describe(
      "Glob patterns matched against repo-relative paths; matches are skipped.",
    ),
  extractGraph: z
    .boolean()
    .optional()
    .describe("Extract entities and relations from each file."),
});

export type ArtifactIngestGitRepoInput = z.infer<
  typeof artifactIngestGitRepoInput
>;

export const artifactIngestGitRepoOutput = z.object({
  /** The queued expander job; it clones the repo and fans out child jobs. */
  jobId: z.uuid(),
  status: z.string(),
});

export type ArtifactIngestGitRepoOutput = z.infer<
  typeof artifactIngestGitRepoOutput
>;

export function executeArtifactIngestGitRepo(
  args: ArtifactIngestGitRepoInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactIngestGitRepoOutput, Error> {
  const extractGraph = Boolean(args.extractGraph);
  return preflightIngestionModels(services, ctx, { extractGraph }).andThen(
    (models) =>
      services.ingestionJobRepo
        .enqueue({
          workspaceId: ctx.workspaceId,
          input: {
            kind: "git",
            repoUrl: args.repoUrl,
            ref: args.ref,
            maxFiles: args.maxFiles,
            excludeGlobs: args.excludeGlobs,
            ...jobModelFields(models),
            extractGraph,
          },
        })
        .map(({ job }) => ({ jobId: job.id, status: job.status })),
  );
}

export const artifactIngestGitRepo = defineTool({
  name: "artifact_ingest_git_repo",
  description: artifactIngestGitRepoDescription,
  input: artifactIngestGitRepoInput,
  output: artifactIngestGitRepoOutput,
  writes: true,
  mutating: true,
  openWorld: true,
  execute: executeArtifactIngestGitRepo,
});
