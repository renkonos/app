import { describe, expect, it } from "bun:test";
import { errAsync, isErr, isOk, okAsync } from "@onrails/result";
import {
  WebFetchError,
  type WebFetcher,
  type WebPageContent,
} from "@renkonos/web";
import type { AgentToolServices, ToolCtx } from "./types";
import { executeWebFetch } from "./web-fetch";

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };

type FetchCallOptions = { signal?: AbortSignal };

const page = (overrides: Partial<WebPageContent> = {}): WebPageContent => ({
  url: "https://bun.sh/docs",
  title: "Bun docs",
  content: "# Bun\n\nA fast JS runtime.",
  excerpt: "A fast JS runtime.",
  byline: "",
  siteName: "bun.sh",
  ...overrides,
});

const fetcher = (
  onFetch: (url: string, options?: FetchCallOptions) => void = () => undefined,
  result: WebPageContent = page(),
): WebFetcher => ({
  fetch: (url, options) => {
    onFetch(url, options);
    return okAsync(result);
  },
});

// Partial stub for unit test context
const servicesWith = (webFetcher?: WebFetcher): AgentToolServices =>
  ({ webFetcher }) as unknown as AgentToolServices;

describe("web_fetch", () => {
  it("reports a missing fetcher instead of throwing mid-turn", async () => {
    const result = await executeWebFetch(
      { url: "https://bun.sh", maxChars: 20_000 },
      servicesWith(undefined),
      ctx,
    );

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.message).toContain("not available");
  });

  it("returns distilled Markdown under content", async () => {
    const result = await executeWebFetch(
      { url: "https://bun.sh/docs", maxChars: 20_000 },
      servicesWith(fetcher()),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toEqual({
      url: "https://bun.sh/docs",
      title: "Bun docs",
      content: "# Bun\n\nA fast JS runtime.",
      contentTruncated: false,
      contentLength: "# Bun\n\nA fast JS runtime.".length,
      excerpt: "A fast JS runtime.",
    });
  });

  it("truncates oversized content and reports the full length", async () => {
    const long = "x".repeat(50);
    const result = await executeWebFetch(
      { url: "https://example.com", maxChars: 10 },
      servicesWith(fetcher(() => undefined, page({ content: long }))),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.content).toBe("x".repeat(10));
    expect(result.value.contentTruncated).toBe(true);
    expect(result.value.contentLength).toBe(50);
  });

  it("forwards the caller's abort signal", async () => {
    const seen: Array<{ signal?: AbortSignal }> = [];
    const controller = new AbortController();

    await executeWebFetch(
      { url: "https://bun.sh", maxChars: 20_000 },
      servicesWith(fetcher((_url, options) => seen.push(options ?? {}))),
      { ...ctx, signal: controller.signal },
    );

    expect(seen[0]?.signal).toBe(controller.signal);
  });

  it("propagates a fetch failure as an error result", async () => {
    const failing: WebFetcher = {
      fetch: () =>
        errAsync(new WebFetchError("fetch_failed", "HTTP error 404")),
    };

    const result = await executeWebFetch(
      { url: "https://missing.example", maxChars: 20_000 },
      servicesWith(failing),
      ctx,
    );
    expect(isErr(result)).toBe(true);
  });
});
