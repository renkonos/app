import { describe, expect, test } from "bun:test";
import { isErr, isOk } from "@onrails/result";
import { WebExtractorClient } from "./extractor-client";

const BASE = "http://extractor.test";
const TOKEN = "tok";

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("WebExtractorClient", () => {
  test("posts to /extract with token + url and parses success body", async () => {
    let captured: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      captured = { url: String(url), init: init ?? {} };
      return jsonResponse(200, {
        url: "https://target.example/article",
        title: "Hello",
        content: "# Hello",
        excerpt: "Hi",
        byline: "",
        siteName: "Example",
      });
    }) as unknown as typeof fetch;

    const client = new WebExtractorClient({
      baseUrl: BASE,
      token: TOKEN,
      fetchImpl,
    });
    const res = await client.fetch("https://target.example/article");
    expect(isOk(res)).toBe(true);

    expect(captured?.url).toBe(`${BASE}/extract`);
    expect(captured?.init.method).toBe("POST");
    const headers = new Headers(captured?.init.headers as HeadersInit);
    expect(headers.get("x-extractor-token")).toBe(TOKEN);
    expect(headers.get("content-type")).toBe("application/json");
    const body = JSON.parse(captured?.init.body as string);
    expect(body).toEqual({ url: "https://target.example/article" });

    if (isOk(res)) {
      expect(res.value.title).toBe("Hello");
      expect(res.value.content).toBe("# Hello");
    }
  });

  test("forwards options when allowPrivateAddresses or maxBytes set", async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      captured = init;
      return jsonResponse(200, {
        url: "u",
        title: "t",
        content: "c",
        excerpt: "",
        byline: "",
        siteName: "",
      });
    }) as unknown as typeof fetch;

    const client = new WebExtractorClient({
      baseUrl: BASE,
      token: TOKEN,
      allowPrivateAddresses: true,
      maxBytes: 1024,
      fetchImpl,
    });
    await client.fetch("https://x.example/");
    expect(JSON.parse(captured?.body as string)).toEqual({
      url: "https://x.example/",
      options: { allowPrivateAddresses: true, maxBytes: 1024 },
    });
  });

  test("structured 422 error reconstructs WebFetchError with retryable flag", async () => {
    const fetchImpl = (async () =>
      jsonResponse(422, {
        error: {
          code: "parse_failed",
          message: "could not extract",
          retryable: false,
        },
      })) as unknown as typeof fetch;

    const client = new WebExtractorClient({
      baseUrl: BASE,
      token: TOKEN,
      fetchImpl,
    });
    const res = await client.fetch("https://x.example/");
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("parse_failed");
      expect(res.error.message).toBe("could not extract");
      expect(res.error.retryable).toBe(false);
    }
  });

  test("network failure to sidecar maps to retryable fetch_failed", async () => {
    const fetchImpl = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;

    const client = new WebExtractorClient({
      baseUrl: BASE,
      token: TOKEN,
      fetchImpl,
    });
    const res = await client.fetch("https://x.example/");
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("fetch_failed");
      expect(res.error.retryable).toBe(true);
      expect(res.error.message).toContain("ECONNREFUSED");
    }
  });

  test("non-JSON error body falls back to status-derived unknown", async () => {
    const fetchImpl = (async () =>
      new Response("oops", { status: 503 })) as unknown as typeof fetch;

    const client = new WebExtractorClient({
      baseUrl: BASE,
      token: TOKEN,
      fetchImpl,
    });
    const res = await client.fetch("https://x.example/");
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("unknown");
      expect(res.error.retryable).toBe(true);
    }
  });

  test("trims trailing slash in baseUrl", async () => {
    let captured: string | undefined;
    const fetchImpl = (async (url: string) => {
      captured = String(url);
      return jsonResponse(200, {
        url: "u",
        title: "t",
        content: "c",
        excerpt: "",
        byline: "",
        siteName: "",
      });
    }) as unknown as typeof fetch;

    const client = new WebExtractorClient({
      baseUrl: `${BASE}///`,
      token: TOKEN,
      fetchImpl,
    });
    await client.fetch("https://x.example/");
    expect(captured).toBe(`${BASE}/extract`);
  });
});
