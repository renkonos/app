import { describe, expect, test } from "bun:test";
import { isErr, isOk, type Settings, SettingsSchema } from "@renkonos/core";
import { OllamaProvider } from "./ollama-provider";

type CapturedRequest = {
  url: string;
  init?: RequestInit;
};

const settings = (
  ollama?: NonNullable<Settings["inference"]["ollama"]>,
): Settings =>
  SettingsSchema.parse({
    inference: {
      provider: "ollama",
      ollama,
    },
  });

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const createFetch = (response: unknown, captured: CapturedRequest[]) =>
  ((url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init });
    return Promise.resolve(jsonResponse(response));
  }) as typeof fetch;

describe("OllamaProvider embedBatch", () => {
  test("makes a single HTTP request to /api/embed", async () => {
    const captured: CapturedRequest[] = [];
    const provider = new OllamaProvider(
      settings({ host: "http://localhost:11434", embeddingModel: "bge-m3" }),
      {},
      {
        fetchImpl: createFetch(
          {
            embeddings: [
              [0.1, 0.2, 0.3],
              [0.4, 0.5, 0.6],
              [0.7, 0.8, 0.9],
            ],
          },
          captured,
        ),
      },
    );

    const result = await provider
      .embedBatch(["text1", "text2", "text3"], {
        model: "bge-m3",
      })
      .match(
        (vectors) => vectors,
        (error) => error,
      );

    expect(result).toEqual([
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
      [0.7, 0.8, 0.9],
    ]);
    expect(captured.length).toBe(1);
    expect(captured[0]?.url).toBe("http://localhost:11434/api/embed");
    expect(captured[0]?.init?.method).toBe("POST");
  });

  test("includes all input texts in the request", async () => {
    const captured: CapturedRequest[] = [];
    const provider = new OllamaProvider(
      settings({ host: "http://localhost:11434", embeddingModel: "bge-m3" }),
      {},
      {
        fetchImpl: createFetch(
          { embeddings: [[0.1], [0.2], [0.3], [0.4]] },
          captured,
        ),
      },
    );

    await provider.embedBatch(["a", "b", "c", "d"]).match(
      () => undefined,
      () => undefined,
    );

    const body = JSON.parse(String(captured[0]?.init?.body)) as {
      input: string[];
    };
    expect(body.input.length).toBe(4);
    expect(body.input).toEqual(["a", "b", "c", "d"]);
  });

  test("returns embeddings in input order", async () => {
    const captured: CapturedRequest[] = [];
    const provider = new OllamaProvider(
      settings({ host: "http://localhost:11434", embeddingModel: "bge-m3" }),
      {},
      {
        fetchImpl: createFetch(
          {
            embeddings: [[10], [20], [30], [40], [50]],
          },
          captured,
        ),
      },
    );

    const result = await provider
      .embedBatch(["first", "second", "third", "fourth", "fifth"], {
        model: "bge-m3",
      })
      .match(
        (vectors) => vectors,
        (error) => error,
      );

    expect(result).toEqual([[10], [20], [30], [40], [50]]);
  });

  test("errs on non-200 response", async () => {
    const errorFetch = ((_url: string | URL | Request, _init?: RequestInit) =>
      Promise.resolve(
        new Response("Not Found", { status: 404, statusText: "Not Found" }),
      )) as typeof fetch;

    const provider = new OllamaProvider(
      settings({ host: "http://localhost:11434", embeddingModel: "bge-m3" }),
      {},
      { fetchImpl: errorFetch },
    );

    const result = await provider.embedBatch(["text"]);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toMatch(/404/);
    }
  });

  test("applies embedding prefix to inputs", async () => {
    const captured: CapturedRequest[] = [];
    const provider = new OllamaProvider(
      settings({ host: "http://localhost:11434", embeddingModel: "bge-m3" }),
      {},
      {
        fetchImpl: createFetch({ embeddings: [[0.1]] }, captured),
      },
    );

    const result = await provider
      .embedBatch(["query text"], { model: "bge-m3", inputType: "query" })
      .match(
        (vectors) => vectors,
        (error) => error,
      );

    expect(result).toEqual([[0.1]]);
    expect(captured.length).toBe(1);
    const body = JSON.parse(String(captured[0]?.init?.body)) as {
      input: string[];
    };
    // bge-m3 has empty prefixes, so input should be unchanged
    expect(body.input[0]).toBe("query text");
  });
});

describe("OllamaProvider model resolution", () => {
  test("uses embedded model when settings pin it", () => {
    const provider = new OllamaProvider(
      settings({ embeddingModel: "bge-m3" }),
      {},
    );
    const result = provider.getDefaultEmbeddingModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("bge-m3");
  });

  test("uses resolved embedding model when settings has no pin", () => {
    const provider = new OllamaProvider(settings(), {
      embeddingModel: "from-catalog",
    });
    const result = provider.getDefaultEmbeddingModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("from-catalog");
  });

  test("uses default embedding model when neither settings nor resolved provides one", () => {
    const provider = new OllamaProvider(settings(), {});
    const result = provider.getDefaultEmbeddingModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("bge-m3:latest");
  });
});
