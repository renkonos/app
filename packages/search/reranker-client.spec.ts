import { describe, expect, it } from "bun:test";
import { isOk } from "@renkonos/core";
import { HttpReranker } from "./reranker-client";

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("HttpReranker", () => {
  it("posts {query, texts} to /rerank with a bearer token", async () => {
    let captured: { url: string; init?: RequestInit } | undefined;
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      captured = { url: String(url), init };
      return jsonResponse([
        { index: 1, score: 0.9 },
        { index: 0, score: 0.2 },
      ]);
    }) as unknown as typeof fetch;

    const reranker = new HttpReranker({
      baseUrl: "http://tei.local:8080/",
      token: "secret",
      fetchImpl,
    });
    const result = await reranker.rerank("alan", ["doc a", "doc b"]);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual([
        { index: 1, score: 0.9 },
        { index: 0, score: 0.2 },
      ]);
    }
    expect(captured?.url).toBe("http://tei.local:8080/rerank");
    expect(captured?.init?.method).toBe("POST");
    const headers = new Headers(captured?.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(String(captured?.init?.body))).toEqual({
      query: "alan",
      texts: ["doc a", "doc b"],
    });
  });

  it("includes model in the body only when configured", async () => {
    let body: Record<string, unknown> | undefined;
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return jsonResponse([]);
    }) as unknown as typeof fetch;

    const reranker = new HttpReranker({
      baseUrl: "http://tei.local:8080",
      token: "t",
      model: "bge-reranker-base",
      fetchImpl,
    });
    await reranker.rerank("q", ["d"]);
    expect(body?.model).toBe("bge-reranker-base");
  });

  it("unwraps a { results } envelope from compatible servers", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        results: [{ index: 0, score: 0.5 }],
      })) as unknown as typeof fetch;
    const reranker = new HttpReranker({
      baseUrl: "http://tei.local:8080",
      token: "t",
      fetchImpl,
    });
    const result = await reranker.rerank("q", ["d"]);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual([{ index: 0, score: 0.5 }]);
  });
});
