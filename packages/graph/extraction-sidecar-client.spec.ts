import { describe, expect, it } from "bun:test";
import { isErr, isOk } from "@renkonos/core";
import { HttpExtractionSidecar } from "./extraction-sidecar-client";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const okBody = {
  entities: [{ text: "Ada", label: "Person", score: 0.9, start: 0, end: 3 }],
  relations: [
    { from: "Ada", to: "Analytical Engine", label: "created", score: 0.8 },
  ],
};

describe("HttpExtractionSidecar", () => {
  it("posts the request to /extract with a bearer token", async () => {
    let captured: { url: string; init?: RequestInit } | undefined;
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      captured = { url: String(url), init };
      return jsonResponse(okBody);
    }) as unknown as typeof fetch;

    const sidecar = new HttpExtractionSidecar({
      baseUrl: "http://sidecar.local:8086/",
      token: "secret",
      fetchImpl,
    });
    const result = await sidecar.extract("Ada created the engine.", {
      entityLabels: ["Person"],
      relationLabels: ["created"],
      threshold: 0.3,
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.entities[0]?.text).toBe("Ada");
      expect(result.value.relations[0]?.label).toBe("created");
    }
    expect(captured?.url).toBe("http://sidecar.local:8086/extract");
    expect(captured?.init?.method).toBe("POST");
    const headers = new Headers(captured?.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(String(captured?.init?.body))).toEqual({
      text: "Ada created the engine.",
      entity_labels: ["Person"],
      relation_labels: ["created"],
      threshold: 0.3,
    });
  });

  it("includes model in the body only when configured", async () => {
    let body: Record<string, unknown> | undefined;
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return jsonResponse({ entities: [], relations: [] });
    }) as unknown as typeof fetch;

    const sidecar = new HttpExtractionSidecar({
      baseUrl: "http://sidecar.local:8086",
      token: "t",
      model: "gliner_multi-v2.1",
      fetchImpl,
    });
    await sidecar.extract("doc", {
      entityLabels: ["Person"],
      relationLabels: [],
    });
    expect(body?.model).toBe("gliner_multi-v2.1");
  });

  it("drops malformed rows from the response", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        entities: [
          { text: "Ada", label: "Person", score: 0.9, start: 0, end: 3 },
          { text: "NoScore", label: "Person", start: 0, end: 7 },
        ],
        relations: [{ from: "Ada", label: "created", score: 0.8 }],
      })) as unknown as typeof fetch;

    const sidecar = new HttpExtractionSidecar({
      baseUrl: "http://sidecar.local:8086",
      token: "t",
      fetchImpl,
    });
    const result = await sidecar.extract("doc", {
      entityLabels: ["Person"],
      relationLabels: ["created"],
    });
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      // The score-less entity and the `to`-less relation are dropped.
      expect(result.value.entities).toHaveLength(1);
      expect(result.value.relations).toHaveLength(0);
    }
  });

  it("returns an error result when the sidecar responds 5xx", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ detail: "boom" }, 500)) as unknown as typeof fetch;

    const sidecar = new HttpExtractionSidecar({
      baseUrl: "http://sidecar.local:8086",
      token: "t",
      fetchImpl,
    });
    const result = await sidecar.extract("doc", {
      entityLabels: ["Person"],
      relationLabels: [],
    });
    expect(isErr(result)).toBe(true);
  });
});
