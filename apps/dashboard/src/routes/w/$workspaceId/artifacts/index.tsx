import { createFileRoute } from "@tanstack/react-router";
import { ArtifactsPage } from "~/features/artifacts/artifacts-page";
import { fetchServerPaginated, fetchServerValue } from "~/server/response";
import {
  listArtifacts,
  listArtifactTree,
  listRepoGroups,
} from "~/server/services";

export const Route = createFileRoute("/w/$workspaceId/artifacts/")({
  loaderDeps: ({ search }) => ({
    q: search.q,
    repo: search.repo,
    view: search.view,
    page: search.page,
    limit: search.limit,
  }),
  loader: async ({ deps, context }) => {
    const [list, repos, tree] = await Promise.all([
      fetchServerPaginated(() =>
        listArtifacts({
          data: {
            workspaceId: context.workspaceId,
            search: deps.q,
            repo: deps.repo || undefined,
            limit: deps.limit,
            offset: (deps.page - 1) * deps.limit,
          },
        }),
      ),
      fetchServerValue(
        () => listRepoGroups({ data: { workspaceId: context.workspaceId } }),
        [],
      ),
      deps.view === "tree"
        ? fetchServerValue(
            () =>
              listArtifactTree({
                data: {
                  workspaceId: context.workspaceId,
                  repo: deps.repo || undefined,
                },
              }),
            [],
          )
        : Promise.resolve([]),
    ]);
    return { list, repos, tree, workspaceId: context.workspaceId };
  },
  component: ArtifactsIndexRoute,
});

function ArtifactsIndexRoute() {
  const { list, repos, tree, workspaceId } = Route.useLoaderData();
  const search = Route.useSearch();
  return (
    <ArtifactsPage
      workspaceId={workspaceId}
      list={list}
      repos={repos}
      tree={tree}
      search={search}
    />
  );
}
