import type { EntitiesLoaderData } from "./load-entities-data";
import {
  type EntitiesSearchParams,
  type EntitiesUpdateSearchFn,
  PAGE_SIZE,
} from "./types";
import { useEntitiesSearchQuery } from "./use-entities-search-query";
import { useEntityDetailQuery } from "./use-entity-detail-query";
import { useEntityTypesQuery } from "./use-entity-types-query";

type UseEntitiesPageArgs = {
  loaderData: EntitiesLoaderData | undefined;
  search: EntitiesSearchParams;
  updateSearch: EntitiesUpdateSearchFn;
  workspaceId: string;
};

const EMPTY_PAGE = { items: [], total: 0 };

export function useEntitiesPage({
  loaderData,
  search,
  updateSearch,
  workspaceId,
}: UseEntitiesPageArgs) {
  const entitiesResponse = loaderData?.entitiesResponse ?? EMPTY_PAGE;

  const { query, setQuery, isDebouncing } = useEntitiesSearchQuery(
    search,
    updateSearch,
  );
  const entityTypesQuery = useEntityTypesQuery(workspaceId);

  // The sheet is a function of the URL, not of mirrored local state — a
  // second copy in `useState` is what allowed a stale entity to render
  // after the underlying page changed.
  const selectedEntityId = search.entity ?? null;
  const entityDetailQuery = useEntityDetailQuery(workspaceId, selectedEntityId);

  const page = search.page ?? 1;
  const total = entitiesResponse.total;

  return {
    entityTypes: entityTypesQuery.data ?? [],
    entitiesList: entitiesResponse.items,
    total,
    query,
    setQuery,
    isDebouncing,
    isFiltered: Boolean(search.q || search.type),
    typeFilter: search.type ?? "all",
    isDetailOpen: selectedEntityId !== null,
    entityDetailQuery,
    openEntity: (id: string) =>
      updateSearch((prev) => ({ ...prev, entity: id })),
    closeEntity: () => updateSearch((prev) => ({ ...prev, entity: undefined })),
    clearFilters: () =>
      updateSearch((prev) => ({
        ...prev,
        q: undefined,
        type: undefined,
        page: undefined,
      })),
    setTypeFilter: (value: string) =>
      updateSearch((prev) => ({
        ...prev,
        type: value === "all" ? undefined : value,
        page: undefined,
      })),
    setPage: (next: number) =>
      updateSearch((prev) => ({ ...prev, page: next <= 1 ? undefined : next })),
    page,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    rangeStart: total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1,
    rangeEnd: Math.min(page * PAGE_SIZE, total),
  };
}
