import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EntitiesPage } from "~/features/entities/entities-page";
import { loadEntitiesData } from "~/features/entities/load-entities-data";
import {
  loaderDepsFromSearch,
  parseEntitiesSearchParams,
} from "~/features/entities/types";

export const Route = createFileRoute("/w/$workspaceId/entities")({
  validateSearch: parseEntitiesSearchParams,
  loaderDeps: ({ search }) => loaderDepsFromSearch(search),
  loader: async ({ deps, context }) =>
    loadEntitiesData({ ...deps, workspaceId: context.workspaceId }),
  component: EntitiesRoute,
});

function EntitiesRoute() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  return (
    <EntitiesPage
      loaderData={data}
      search={search}
      updateSearch={(fn) => navigate({ search: fn })}
    />
  );
}
