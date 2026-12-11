import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import { createHttpClient, type Settings } from "@renkonos/core";
import { z } from "zod";

/**
 * Web search behind one port with three interchangeable adapters, so the
 * `web_search` tool and the browser sandbox's `search.web(...)` never learn
 * which engine is configured — and an instance with no key at all degrades to
 * a clear "search is unconfigured" instead of a provider-shaped error.
 */
export type WebSearchProviderName = "brave" | "tavily" | "searxng";

/** How recent a result must be; mapped to each engine's own vocabulary. */
export type WebSearchFreshness = "day" | "week" | "month" | "year";

export interface WebSearchQuery {
  query: string;
  limit?: number;
  /**
   * Restrict to one host. Sent as a `site:` operator rather than a native
   * filter — every engine here understands it, none share a parameter for it.
   */
  site?: string;
  freshness?: WebSearchFreshness;
  signal?: AbortSignal;
}

export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  /** ISO 8601 when the engine reports one; most results carry no date. */
  publishedAt?: string;
}

export interface WebSearchResponse {
  provider: WebSearchProviderName;
  /** The query as sent, including any folded-in `site:` operator. */
  query: string;
  hits: WebSearchHit[];
}

export interface WebSearchProvider {
  readonly name: WebSearchProviderName;
  search(query: WebSearchQuery): ResultAsync<WebSearchResponse, Error>;
}

export interface CreateWebSearchProviderOptions {
  /** Injectable for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
}

/**
 * A search API is a single round trip to a third party — slow enough that the
 * agent's 120s tool budget shouldn't be the first thing to fire, fast enough
 * that a wedged provider must not hold the sandbox lane open.
 */
const SEARCH_TIMEOUT_MS = 15_000;

const DEFAULT_LIMIT = 5;

const HTML_TAG = /<[^>]*>/g;
/** Brave marks query terms with `<strong>`; the model wants the text only. */
const stripTags = (value: string): string => value.replace(HTML_TAG, "").trim();

const withSite = (query: string, site: string | undefined): string =>
  site ? `${query} site:${site}` : query;

const clampLimit = (requested: number | undefined, max: number): number =>
  Math.min(requested ?? DEFAULT_LIMIT, max);

// --- Brave ----------------------------------------------------------------

const braveFreshness: Record<WebSearchFreshness, string> = {
  day: "pd",
  week: "pw",
  month: "pm",
  year: "py",
};

const braveResponse = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            title: z.string().default(""),
            url: z.string(),
            description: z.string().default(""),
            page_age: z.string().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
});

const createBraveProvider = (
  apiKey: string,
  maxResults: number,
  options: CreateWebSearchProviderOptions,
): WebSearchProvider => {
  const http = createHttpClient({
    baseUrl: "https://api.search.brave.com/res/v1",
    headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
    timeoutMs: SEARCH_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });

  return {
    name: "brave",
    search: (query) => {
      const q = withSite(query.query, query.site);
      const params = new URLSearchParams({
        q,
        count: String(clampLimit(query.limit, maxResults)),
      });
      if (query.freshness)
        params.set("freshness", braveFreshness[query.freshness]);

      return http
        .json<unknown>(`/web/search?${params}`, { signal: query.signal })
        .andThen(parseWith(braveResponse))
        .map((body) => ({
          provider: "brave" as const,
          query: q,
          hits: (body.web?.results ?? []).map((result) => ({
            title: stripTags(result.title),
            url: result.url,
            snippet: stripTags(result.description),
            ...(result.page_age ? { publishedAt: result.page_age } : {}),
          })),
        }));
    },
  };
};

// --- Tavily ---------------------------------------------------------------

const tavilyResponse = z.object({
  results: z
    .array(
      z.object({
        title: z.string().default(""),
        url: z.string(),
        content: z.string().default(""),
        published_date: z.string().optional(),
      }),
    )
    .default([]),
});

const createTavilyProvider = (
  apiKey: string,
  maxResults: number,
  options: CreateWebSearchProviderOptions,
): WebSearchProvider => {
  const http = createHttpClient({
    baseUrl: "https://api.tavily.com",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    timeoutMs: SEARCH_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });

  return {
    name: "tavily",
    search: (query) => {
      const q = withSite(query.query, query.site);
      return http
        .json<unknown>("/search", {
          method: "POST",
          signal: query.signal,
          body: JSON.stringify({
            query: q,
            max_results: clampLimit(query.limit, maxResults),
            ...(query.freshness ? { time_range: query.freshness } : {}),
          }),
        })
        .andThen(parseWith(tavilyResponse))
        .map((body) => ({
          provider: "tavily" as const,
          query: q,
          hits: body.results.map((result) => ({
            title: result.title,
            url: result.url,
            snippet: result.content,
            ...(result.published_date
              ? { publishedAt: result.published_date }
              : {}),
          })),
        }));
    },
  };
};

// --- SearXNG --------------------------------------------------------------

const searxngResponse = z.object({
  results: z
    .array(
      z.object({
        title: z.string().default(""),
        url: z.string(),
        content: z.string().default(""),
        publishedDate: z.string().nullish(),
      }),
    )
    .default([]),
});

const createSearxngProvider = (
  baseUrl: string,
  maxResults: number,
  options: CreateWebSearchProviderOptions,
): WebSearchProvider => {
  const http = createHttpClient({
    baseUrl: baseUrl.replace(/\/$/, ""),
    headers: { Accept: "application/json" },
    timeoutMs: SEARCH_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });

  return {
    name: "searxng",
    search: (query) => {
      const q = withSite(query.query, query.site);
      const params = new URLSearchParams({ q, format: "json" });
      if (query.freshness) params.set("time_range", query.freshness);

      return (
        http
          .json<unknown>(`/search?${params}`, { signal: query.signal })
          .andThen(parseWith(searxngResponse))
          // SearXNG has no result-count parameter — it returns a whole page of
          // aggregated engine results, so the cap is applied here.
          .map((body) => ({
            provider: "searxng" as const,
            query: q,
            hits: body.results
              .slice(0, clampLimit(query.limit, maxResults))
              .map((result) => ({
                title: result.title,
                url: result.url,
                snippet: result.content,
                ...(result.publishedDate
                  ? { publishedAt: result.publishedDate }
                  : {}),
              })),
          }))
      );
    },
  };
};

// --- Factory --------------------------------------------------------------

const parseWith =
  <T>(schema: z.ZodType<T>) =>
  (body: unknown): ResultAsync<T, Error> => {
    const parsed = schema.safeParse(body);
    return parsed.success
      ? okAsync(parsed.data)
      : errAsync(
          new Error(`unexpected search response: ${parsed.error.message}`),
        );
  };

/**
 * Builds the configured provider, or `undefined` when search is switched off
 * (`provider: "none"`) or its credential is missing. Callers surface that as
 * an unconfigured-capability message; nothing throws at call time.
 */
export function createWebSearchProvider(
  settings: Settings,
  options: CreateWebSearchProviderOptions = {},
): WebSearchProvider | undefined {
  const { provider, apiKey, baseUrl, maxResults } = settings.web.search;

  if (provider === "brave" && apiKey) {
    return createBraveProvider(apiKey, maxResults, options);
  }
  if (provider === "tavily" && apiKey) {
    return createTavilyProvider(apiKey, maxResults, options);
  }
  if (provider === "searxng" && baseUrl) {
    return createSearxngProvider(baseUrl, maxResults, options);
  }
  return undefined;
}
