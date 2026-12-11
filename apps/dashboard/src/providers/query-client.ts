import { QueryClient } from "@tanstack/react-query";

const makeQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
        gcTime: 5 * 60 * 1000,
      },
    },
  });

let browserQueryClient: QueryClient | undefined;

/**
 * SSR-aware QueryClient access (per TanStack Query SSR docs): the server
 * gets a fresh client per request render so cached data never bleeds
 * across requests; the browser keeps a singleton so the cache survives
 * navigations and re-renders.
 */
export function getQueryClient(): QueryClient {
  if (typeof window === "undefined") return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}
