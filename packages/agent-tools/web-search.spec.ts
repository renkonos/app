import { describe, expect, it } from "bun:test";
import { errAsync, isErr, isOk, okAsync } from "@onrails/result";
import type { WebSearchProvider, WebSearchQuery } from "@renkonos/web";
import type { AgentToolServices, ToolCtx } from "./types";
import { executeWebSearch } from "./web-search";

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };

const provider = (
  onSearch: (query: WebSearchQuery) => void = () => undefined,
): WebSearchProvider => ({
  name: "brave",
  search: (query) => {
    onSearch(query);
    return okAsync({
      provider: "brave" as const,
      query: query.query,
      hits: [{ title: "Bun", url: "https://bun.sh", snippet: "A JS runtime" }],
    });
  },
});

const servicesWith = (webSearch?: WebSearchProvider): AgentToolServices =>
  ({ webSearch }) as unknown as AgentToolServices;

describe("web_search", () => {
  it("reports an unconfigured instance instead of failing at the provider", async () => {
    const result = await executeWebSearch(
      { query: "bun" },
      servicesWith(undefined),
      ctx,
    );

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.message).toContain("not configured");
  });

  it("returns the provider's hits under `results`", async () => {
    const result = await executeWebSearch(
      { query: "bun" },
      servicesWith(provider()),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.provider).toBe("brave");
    expect(result.value.results).toEqual([
      { title: "Bun", url: "https://bun.sh", snippet: "A JS runtime" },
    ]);
  });

  it("forwards optional filters only when set, and the caller's abort signal", async () => {
    const seen: WebSearchQuery[] = [];
    const controller = new AbortController();

    await executeWebSearch(
      { query: "bun" },
      servicesWith(provider((q) => seen.push(q))),
      {
        ...ctx,
        signal: controller.signal,
      },
    );
    await executeWebSearch(
      { query: "bun", limit: 3, site: "bun.sh", freshness: "week" },
      servicesWith(provider((q) => seen.push(q))),
      ctx,
    );

    expect(seen[0]).toEqual({ query: "bun", signal: controller.signal });
    expect(seen[1]).toEqual({
      query: "bun",
      limit: 3,
      site: "bun.sh",
      freshness: "week",
    });
  });

  it("propagates a provider failure as an error result", async () => {
    const failing: WebSearchProvider = {
      name: "brave",
      search: () => errAsync(new Error("429 rate limited")),
    };

    const result = await executeWebSearch(
      { query: "bun" },
      servicesWith(failing),
      ctx,
    );
    expect(isErr(result)).toBe(true);
  });
});
