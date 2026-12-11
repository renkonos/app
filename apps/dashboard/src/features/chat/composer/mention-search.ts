import { useQueryClient } from "@tanstack/react-query";
import type { BeautifulMentionsItem } from "lexical-beautiful-mentions";
import { useCallback } from "react";
import { fetchServerPaginated } from "~/server/response";
import { listArtifacts, listEntities } from "~/server/services";

/**
 * What an `@` chip stands for. Artifacts become a first-class
 * `ArtifactReference` data part on the outgoing message, so the agent gets the
 * content itself; entities are inlined as plain `@Name` text for the model to
 * resolve through `graph_search`, since there is no server-side entity
 * reference type today.
 */
export type MentionKind = "artifact" | "entity";

/** Data carried on a `BeautifulMentionNode`, read back at serialize time. */
export type MentionData = {
  kind: MentionKind;
  id: string;
  /** Right-aligned detail in the menu — the artifact or entity type. */
  sub: string;
};

const LIMIT = 6;
const STALE_MS = 30_000;

const asItem = (value: string, data: MentionData): BeautifulMentionsItem => ({
  value,
  ...data,
});

/**
 * Async `onSearch` for `BeautifulMentionsPlugin`'s `@` trigger, hitting the
 * artifact and entity indexes in parallel.
 *
 * Search runs server-side rather than filtering a prefetched list: a mature
 * workspace holds far more than one page of either, so client-side filtering
 * would quietly stop finding things past the first 100 rows. `fetchQuery`
 * (not `useQuery`) because the query text is an argument here, not state —
 * results still land in the react-query cache, so backspacing to a prefix the
 * user already typed resolves without a round trip.
 */
export function useMentionSearch(workspaceId: string) {
  const queryClient = useQueryClient();

  return useCallback(
    async (query: string | null): Promise<BeautifulMentionsItem[]> => {
      const search = query?.trim() || undefined;

      const [artifacts, entities] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: ["composer-mention", "artifact", workspaceId, search],
          queryFn: () =>
            fetchServerPaginated(() =>
              listArtifacts({ data: { workspaceId, search, limit: LIMIT } }),
            ),
          staleTime: STALE_MS,
        }),
        queryClient.fetchQuery({
          queryKey: ["composer-mention", "entity", workspaceId, search],
          queryFn: () =>
            fetchServerPaginated(() =>
              listEntities({ data: { workspaceId, search, limit: LIMIT } }),
            ),
          staleTime: STALE_MS,
        }),
      ]);

      return [
        ...artifacts.items.map((a) =>
          asItem(a.title, { kind: "artifact", id: a.id, sub: a.type }),
        ),
        ...entities.items.map((e) =>
          asItem(e.name, { kind: "entity", id: e.id, sub: e.type }),
        ),
      ];
    },
    [queryClient, workspaceId],
  );
}
