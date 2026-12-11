import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import { type Settings, SettingsSchema } from "@renkonos/core";
import { createWebSearchProvider } from "./search";

type Captured = { url: string; init: RequestInit };

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const capturingFetch = (body: unknown) => {
  const calls: Captured[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return jsonResponse(body);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
};

const settingsWith = (search: Partial<Settings["web"]["search"]>): Settings =>
  SettingsSchema.parse({
    web: { search: { provider: "none", maxResults: 10, ...search } },
  });

describe("createWebSearchProvider", () => {
  test("returns undefined when search is unconfigured", () => {
    expect(createWebSearchProvider(settingsWith({}))).toBeUndefined();
  });

  test("returns undefined when the provider's credential is missing", () => {
    expect(
      createWebSearchProvider(settingsWith({ provider: "brave" })),
    ).toBeUndefined();
    expect(
      createWebSearchProvider(settingsWith({ provider: "searxng" })),
    ).toBeUndefined();
  });

  test("brave: sends the key as a header and strips markup from snippets", async () => {
    const { calls, fetchImpl } = capturingFetch({
      web: {
        results: [
          {
            title: "Bun docs",
            url: "https://bun.sh/docs",
            description: "The <strong>Bun</strong> runtime",
            page_age: "2026-01-02T00:00:00Z",
          },
        ],
      },
    });
    const provider = createWebSearchProvider(
      settingsWith({ provider: "brave", apiKey: "key-1" }),
      { fetchImpl },
    );

    const result = await provider?.search({ query: "bun", limit: 3 });
    expect(result && isOk(result)).toBe(true);
    if (!result || !isOk(result)) return;

    expect(result.value.hits).toEqual([
      {
        title: "Bun docs",
        url: "https://bun.sh/docs",
        snippet: "The Bun runtime",
        publishedAt: "2026-01-02T00:00:00Z",
      },
    ]);
    const headers = new Headers(calls[0]?.init.headers as HeadersInit);
    expect(headers.get("x-subscription-token")).toBe("key-1");
    expect(calls[0]?.url).toContain("count=3");
  });

  test("brave: caps `limit` at the configured maxResults", async () => {
    const { calls, fetchImpl } = capturingFetch({ web: { results: [] } });
    const provider = createWebSearchProvider(
      settingsWith({ provider: "brave", apiKey: "key-1", maxResults: 5 }),
      { fetchImpl },
    );

    await provider?.search({ query: "bun", limit: 50 });
    expect(calls[0]?.url).toContain("count=5");
  });

  test("folds `site` into the query as a site: operator", async () => {
    const { calls, fetchImpl } = capturingFetch({ results: [] });
    const provider = createWebSearchProvider(
      settingsWith({ provider: "tavily", apiKey: "key-2" }),
      { fetchImpl },
    );

    const result = await provider?.search({ query: "sqlite", site: "bun.sh" });
    expect(result && isOk(result)).toBe(true);

    const body = JSON.parse(String(calls[0]?.init.body));
    expect(body.query).toBe("sqlite site:bun.sh");
  });

  test("tavily: maps freshness onto time_range", async () => {
    const { calls, fetchImpl } = capturingFetch({ results: [] });
    const provider = createWebSearchProvider(
      settingsWith({ provider: "tavily", apiKey: "key-2" }),
      { fetchImpl },
    );

    await provider?.search({ query: "release notes", freshness: "week" });
    expect(JSON.parse(String(calls[0]?.init.body)).time_range).toBe("week");
  });

  test("searxng: applies the result cap the engine has no parameter for", async () => {
    const { fetchImpl } = capturingFetch({
      results: Array.from({ length: 9 }, (_, index) => ({
        title: `r${index}`,
        url: `https://example.test/${index}`,
        content: "snippet",
      })),
    });
    const provider = createWebSearchProvider(
      settingsWith({ provider: "searxng", baseUrl: "http://searx.test/" }),
      { fetchImpl },
    );

    const result = await provider?.search({ query: "bun", limit: 2 });
    expect(result && isOk(result)).toBe(true);
    if (!result || !isOk(result)) return;
    expect(result.value.hits).toHaveLength(2);
    expect(result.value.provider).toBe("searxng");
  });

  test("errors when the response doesn't match the provider's shape", async () => {
    const { fetchImpl } = capturingFetch({ web: { results: [{ nope: 1 }] } });
    const provider = createWebSearchProvider(
      settingsWith({ provider: "brave", apiKey: "key-1" }),
      { fetchImpl },
    );

    const result = await provider?.search({ query: "bun" });
    expect(result && isErr(result)).toBe(true);
  });
});
