import { useQuery } from "@tanstack/react-query";
import { fetchServerList } from "~/server/response";
import { listEntityTypes } from "~/server/services";

/**
 * The type-filter options. Independent of `q`/`type`/`page`, so it sits
 * outside the route loader — otherwise every debounced keystroke refetched
 * the whole option list to render the same select.
 */
export const useEntityTypesQuery = (workspaceId: string) =>
  useQuery<string[]>({
    queryKey: ["entity-types", workspaceId],
    queryFn: () =>
      fetchServerList(() => listEntityTypes({ data: { workspaceId } })),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
