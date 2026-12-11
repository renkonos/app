import { describe, expect, it } from "bun:test";
import { isErr, isOk } from "@renkonos/core";
import { HttpResolutionSidecar } from "./resolution-sidecar-client";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const okBody = {
  pairs: [
    {
      a_id: "a",
      b_id: "b",
      match_probability: 0.94,
      explanation: "name: exact; type: exact",
    },
  ],
};

const entities = [
  { id: "a", name: "OpenAI", aliases: ["Open AI"], type: "Organization" },
  { id: "b", name: "Open-AI", aliases: [], type: "Organization" },
];

describe("HttpResolutionSidecar", () => {
  it("posts entities to /candidates with a bearer token", async () => {
    let captured: { url: string; init?: RequestInit } | undefined;
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      captured = { url: String(url), init };
      return jsonResponse(okBody);
    }) as unknown as typeof fetch;

    const sidecar = new HttpResolutionSidecar({
      baseUrl: "http://sidecar.local:8087/",
      token: "secret",
      fetchImpl,
    });
    const result = await sidecar.candidates(entities, { threshold: 0.7 });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value[0]?.aId).toBe("a");
      expect(result.value[0]?.matchProbability).toBe(0.94);
      expect(result.value[0]?.explanation).toBe("name: exact; type: exact");
    }
    expect(captured?.url).toBe("http://sidecar.local:8087/candidates");
    expect(captured?.init?.method).toBe("POST");
    const headers = new Headers(captured?.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(String(captured?.init?.body))).toEqual({
      entities,
      threshold: 0.7,
    });
  });

  it("omits threshold from the body when unset", async () => {
    let body: Record<string, unknown> | undefined;
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return jsonResponse({ pairs: [] });
    }) as unknown as typeof fetch;

    const sidecar = new HttpResolutionSidecar({
      baseUrl: "http://sidecar.local:8087",
      token: "t",
      fetchImpl,
    });
    await sidecar.candidates(entities);
    expect(body).toEqual({ entities });
    expect("threshold" in (body ?? {})).toBe(false);
  });

  it("drops malformed pairs from the response", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        pairs: [
          { a_id: "a", b_id: "b", match_probability: 0.9, explanation: "ok" },
          { a_id: "c", b_id: "d" }, // no match_probability → dropped
          { a_id: "e", match_probability: 0.8 }, // no b_id → dropped
        ],
      })) as unknown as typeof fetch;

    const sidecar = new HttpResolutionSidecar({
      baseUrl: "http://sidecar.local:8087",
      token: "t",
      fetchImpl,
    });
    const result = await sidecar.candidates(entities);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.aId).toBe("a");
    }
  });

  it("returns an error result when the sidecar responds 5xx", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ detail: "boom" }, 500)) as unknown as typeof fetch;

    const sidecar = new HttpResolutionSidecar({
      baseUrl: "http://sidecar.local:8087",
      token: "t",
      fetchImpl,
    });
    const result = await sidecar.candidates(entities);
    expect(isErr(result)).toBe(true);
  });
});
