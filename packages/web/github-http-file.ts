/** Listing identity needed to stamp HTTP-ingested repo file jobs. */
export type GithubHttpListingRef = {
  owner: string;
  repo: string;
  ref: string;
};

export type GithubHttpFileRef = {
  path: string;
  rawUrl: string;
};

/**
 * Title + provenance metadata for one raw.githubusercontent.com file job.
 * Shared by the dashboard enqueue path and `artifact_ingest_repo`.
 */
export const githubHttpFileJobFields = (
  listing: GithubHttpListingRef,
  file: GithubHttpFileRef,
) => ({
  url: file.rawUrl,
  title: `${listing.repo}/${file.path}`,
  metadata: {
    source: "github" as const,
    repo: `${listing.owner}/${listing.repo}`,
    ref: listing.ref,
    path: file.path,
  },
});
