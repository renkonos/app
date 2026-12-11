import { createFileRoute, Outlet, useParams } from "@tanstack/react-router";
import { z } from "zod";
import { useSourcesExplorerViews } from "~/features/artifacts/sources-explorer-views";

/**
 * Layout route for /artifacts. Validates the list search params here so
 * the detail route (a child) inherits them — its "back to artifacts"
 * link restores the list's filter and page via `search={(prev) => prev}`.
 * Invalid values (e.g. `?page=abc`) fall back to defaults instead of
 * propagating NaN into pagination offsets.
 */
const ArtifactsSearchSchema = z.object({
  q: z.string().default("").catch(""),
  /** Filter the list to artifacts cloned from this `owner/name` repo. */
  repo: z.string().default("").catch(""),
  /** List = paginated flat registry; tree = folder hierarchy by repo/path. */
  view: z.enum(["list", "tree"]).default("list").catch("list"),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(25).catch(25),
});

export const Route = createFileRoute("/w/$workspaceId/artifacts")({
  validateSearch: ArtifactsSearchSchema,
  component: ArtifactsLayout,
});

function ArtifactsLayout() {
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  const detailParams = useParams({
    from: "/w/$workspaceId/artifacts/$artifactId",
    shouldThrow: false,
  });

  useSourcesExplorerViews(workspaceId, search.repo, detailParams?.artifactId);

  return <Outlet />;
}
