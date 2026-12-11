import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { GraphPage } from "~/features/graph/graph-page";
import {
  type GraphUpdateSearchFn,
  parseGraphSearchParams,
} from "~/features/graph/graph-search-params";
import { fetchServerValue } from "~/server/response";
import { getGraphView } from "~/server/services";
import type { GraphView } from "~/server/services/graph-view";

const EMPTY_VIEW: GraphView = {
  nodes: [],
  links: [],
  seedId: null,
  totalEntities: 0,
  truncated: false,
};

export const Route = createFileRoute("/w/$workspaceId/graph")({
  validateSearch: parseGraphSearchParams,
  // focus/hops are part of the loader key: changing either (via the focus
  // chip or a node's "focus" action) re-runs the loader, which re-queries
  // the server-side neighborhood instead of filtering the full graph client
  // side.
  loaderDeps: ({ search }) => ({
    focus: search.focus,
    hops: search.hops,
  }),
  loader: async ({ context, deps }) =>
    fetchServerValue(
      () =>
        getGraphView({
          data: {
            workspaceId: context.workspaceId,
            focus: deps.focus,
            hops: deps.hops,
          },
        }),
      EMPTY_VIEW,
    ),
  component: GraphRoute,
});

function GraphRoute() {
  const view = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  const updateSearch: GraphUpdateSearchFn = useCallback(
    (fn, opts) => void navigate({ search: fn, replace: opts?.replace }),
    [navigate],
  );

  // Large workspaces load a most-connected-seed neighborhood with no focus
  // in the URL. Promote that seed to `focus` so the focus chip + hop
  // controls appear and the user can expand from there. Runs once: the next
  // loader pass has `focus` set, so the guard short-circuits.
  useEffect(() => {
    if (view.truncated && view.seedId && !search.focus) {
      updateSearch((prev) => ({ ...prev, focus: view.seedId ?? undefined }), {
        replace: true,
      });
    }
  }, [view.truncated, view.seedId, search.focus, updateSearch]);

  return (
    <GraphPage
      initialGraphData={view}
      search={search}
      updateSearch={updateSearch}
    />
  );
}
