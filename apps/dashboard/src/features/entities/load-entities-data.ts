import { fetchServerPaginated } from "~/server/response";
import { listEntities } from "~/server/services";
import { type EntitiesLoaderDeps, PAGE_SIZE } from "./types";

export type EntitiesLoaderInput = EntitiesLoaderDeps & {
  /** Resolved by the root route's `beforeLoad` and read from route context. */
  workspaceId: string;
};

/**
 * Only the entity page itself — the type list is query-invariant and lives
 * in its own long-lived client query (`useEntityTypesQuery`) so a debounced
 * keystroke doesn't refetch it alongside the rows.
 */
export async function loadEntitiesData(deps: EntitiesLoaderInput) {
  const entitiesResponse = await fetchServerPaginated(() =>
    listEntities({
      data: {
        workspaceId: deps.workspaceId,
        search: deps.q,
        type: deps.type,
        limit: PAGE_SIZE,
        offset: (deps.page - 1) * PAGE_SIZE,
      },
    }),
  );

  return { entitiesResponse };
}

export type EntitiesLoaderData = Awaited<ReturnType<typeof loadEntitiesData>>;
