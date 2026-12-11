import { useEffect, useState } from "react";
import type { EntitiesSearchParams, EntitiesUpdateSearchFn } from "./types";

const DEBOUNCE_MS = 300;

export function useEntitiesSearchQuery(
  search: EntitiesSearchParams,
  updateSearch: EntitiesUpdateSearchFn,
) {
  const [query, setQuery] = useState(search.q ?? "");
  const committed = search.q ?? "";
  const isDebouncing = query !== committed;

  useEffect(() => {
    if (!isDebouncing) return;
    const timer = setTimeout(() => {
      updateSearch((prev) => ({
        ...prev,
        q: query || undefined,
        page: undefined,
      }));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, isDebouncing, updateSearch]);

  return { query, setQuery, isDebouncing };
}
