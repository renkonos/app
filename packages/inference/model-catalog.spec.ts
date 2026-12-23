import { afterEach, describe, expect, test } from "bun:test";
import { isErr, isOk, okAsync } from "@onrails/result";
import type {
  LlmModel,
  LlmModelUpsertInput,
  LlmProvider,
} from "@renkonos/core";
import {
  type LlmModelUpsertSink,
  refreshOllamaCatalog,
  refreshOpenAiCompatibleCatalog,
  refreshOpenRouterCatalog,
} from "./model-catalog";

type FetchLike = typeof globalThis.fetch;

type FakeRow = LlmModelUpsertInput & { id: string };

const toModel = (row: FakeRow): LlmModel => ({
  id: row.id,
  provider: row.provider as LlmProvider,
  modelId: row.modelId,
  displayName: row.displayName ?? row.modelId,
  role: row.role ?? "both",
  contextLength: row.contextLength ?? null,
  embeddingDim: row.embeddingDim ?? null,
  toolCalling: row.toolCalling ?? true,
  enabled: row.enabled ?? true,
  isDefault: false,
  metadata: row.metadata ?? {},
  lastSeenAt: row.lastSeenAt ?? null,
  createdAt: new Date(),
  updatedAt: new Date(),
});

function makeFakeSink(): { sink: LlmModelUpsertSink; rows: FakeRow[] } {
  const rows: FakeRow[] = [];
  const sink: LlmModelUpsertSink = {
    // Keyed by (provider, modelId): a re-seen model refreshes in place,
    // mirroring the real ON CONFLICT upsert (and re-enabling it).
    upsert(input) {
      const existing = rows.find(
        (r) => r.provider === input.provider && r.modelId === input.modelId,
      );
      const row: FakeRow = existing
        ? Object.assign(existing, input)
        : ((): FakeRow => {
            const created = { ...input, id: crypto.randomUUID() };
            rows.push(created);
            return created;
          })();
      return okAsync(toModel(row));
    },
    disableStale(provider, seenBefore) {
      let disabled = 0;
      for (const row of rows) {
        const seen = row.lastSeenAt;
        const stale = !seen || seen < seenBefore;
        if (row.provider === provider && (row.enabled ?? true) && stale) {
          row.enabled = false;
          disabled += 1;
        }
      }
      return okAsync(disabled);
    },
  };
  return { sink, rows };
}

const realFetch = globalThis.fetch;

afterEach(() => (globalThis.fetch = realFetch));

function installFetchStub(
  handler: (input: Parameters<typeof globalThis.fetch>[0]) => Promise<Response>,
) {
  globalThis.fetch = handler as unknown as FetchLike;
}

describe("refreshOllamaCatalog", () => {
  test("classifies Ollama completion and embedding tags separately", async () => {
    installFetchStub(
      async () =>
        new Response(
          JSON.stringify({
            models: [
              {
                name: "qwen2.5:7b",
                details: { family: "qwen", parameter_size: "7B" },
              },
              { name: "embeddinggemma:300m" },
            ],
          }),
          { status: 200 },
        ),
    );

    const { sink, rows } = makeFakeSink();
    const result = await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(isOk(result)).toBe(true);
    expect(rows.length).toBe(2);
    expect(rows[0]?.modelId).toBe("qwen2.5:7b");
    expect(rows[0]?.role).toBe("completion");
    expect(rows[0]?.embeddingDim).toBeNull();
    expect(rows[0]?.toolCalling).toBe(true);
    expect(rows[0]?.lastSeenAt).toBeInstanceOf(Date);
    expect(rows[0]?.metadata?.parameterSize).toBe("7B");

    const embedding = rows.find((r) => r.modelId === "embeddinggemma:300m");
    expect(embedding?.role).toBe("embedding");
    expect(embedding?.embeddingDim).toBe(768);
    expect(embedding?.toolCalling).toBe(false);
  });

  test("classifies bge-m3 as a 1024-dim embedder despite no 'embed' in the tag", async () => {
    installFetchStub(
      async () =>
        new Response(JSON.stringify({ models: [{ name: "bge-m3:latest" }] }), {
          status: 200,
        }),
    );

    const { sink, rows } = makeFakeSink();
    const result = await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(isOk(result)).toBe(true);
    const bge = rows.find((r) => r.modelId === "bge-m3:latest");
    expect(bge?.role).toBe("embedding");
    expect(bge?.embeddingDim).toBe(1024);
  });

  test("takes an embedder's width from /api/show, and leaves an unknown one null", async () => {
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (String(input).includes("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [
              { name: "qwen3-embedding:4b" },
              { name: "custom-embed:latest" },
              { name: "qwen3.5:4b" },
            ],
          }),
          { status: 200 },
        );
      }
      const { model } = JSON.parse(String(init?.body ?? "{}"));
      const model_info = {
        "general.architecture": "qwen3",
        "qwen3.embedding_length": 2560,
      };
      return new Response(
        JSON.stringify(model === "custom-embed:latest" ? {} : { model_info }),
        { status: 200 },
      );
    }) as unknown as typeof globalThis.fetch;

    const { sink, rows } = makeFakeSink();
    const result = await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(isOk(result)).toBe(true);
    expect(rows.map((r) => [r.modelId, r.embeddingDim])).toEqual([
      ["qwen3-embedding:4b", 2560],
      ["custom-embed:latest", null],
      ["qwen3.5:4b", null],
    ]);
  });

  test("propagates HTTP errors as Err", async () => {
    installFetchStub(
      async () =>
        new Response("nope", { status: 502, statusText: "Bad Gateway" }),
    );
    const { sink } = makeFakeSink();
    const result = await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toContain("502");
    }
  });

  test("derives toolCalling from /api/show capabilities", async () => {
    // /api/show reports tools for qwen but not for gemma3 — detection must
    // override the optimistic name-based default (both would be `true`).
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [{ name: "gemma3:4b" }, { name: "qwen2.5:7b" }],
          }),
          { status: 200 },
        );
      }
      const { model } = JSON.parse(String(init?.body ?? "{}"));
      const capabilities =
        model === "qwen2.5:7b" ? ["completion", "tools"] : ["completion"];
      return new Response(JSON.stringify({ capabilities }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;

    const { sink, rows } = makeFakeSink();
    const result = await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(isOk(result)).toBe(true);
    expect(rows.find((r) => r.modelId === "qwen2.5:7b")?.toolCalling).toBe(
      true,
    );
    expect(rows.find((r) => r.modelId === "gemma3:4b")?.toolCalling).toBe(
      false,
    );
  });

  test("falls back to name-based toolCalling when /api/show has no capabilities", async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      return url.includes("/api/tags")
        ? new Response(JSON.stringify({ models: [{ name: "qwen2.5:7b" }] }), {
            status: 200,
          })
        : new Response(JSON.stringify({ details: {} }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;

    const { sink, rows } = makeFakeSink();
    const result = await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(isOk(result)).toBe(true);
    expect(rows[0]?.toolCalling).toBe(true);
  });
});

describe("refreshOpenRouterCatalog", () => {
  test("derives role + toolCalling from architecture and supported_parameters", async () => {
    installFetchStub(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/models")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "openai/gpt-4o-mini",
                name: "GPT-4o mini",
                context_length: 128000,
                architecture: { output_modalities: ["text"] },
                supported_parameters: ["tools", "temperature"],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/v1/embeddings/models")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "openai/text-embedding-3-small",
                name: "text-embedding-3-small",
                architecture: { output_modalities: ["embedding"] },
                supported_parameters: [],
              },
              {
                id: "qwen/qwen3-embedding-8b",
                architecture: { output_modalities: ["text"] }, // mislabeled but id has 'embedding'
                supported_parameters: [],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const { sink, rows } = makeFakeSink();
    const result = await refreshOpenRouterCatalog("sk-test", sink);
    expect(isOk(result)).toBe(true);

    const completion = rows.find((r) => r.modelId === "openai/gpt-4o-mini");
    expect(completion?.role).toBe("completion");
    expect(completion?.toolCalling).toBe(true);
    expect(completion?.contextLength).toBe(128000);

    const embedding = rows.find(
      (r) => r.modelId === "openai/text-embedding-3-small",
    );
    expect(embedding?.role).toBe("embedding");
    expect(embedding?.toolCalling).toBe(false);

    // Heuristic fallback when the architecture lies but the id contains "embed".
    const embedByName = rows.find(
      (r) => r.modelId === "qwen/qwen3-embedding-8b",
    );
    expect(embedByName?.role).toBe("embedding");
  });

  test("errors out when no API key is provided", async () => {
    const { sink } = makeFakeSink();
    const result = await refreshOpenRouterCatalog("", sink);
    expect(isErr(result)).toBe(true);
  });
});

describe("refreshOpenAiCompatibleCatalog", () => {
  test("classifies /models rows conservatively by model id", async () => {
    installFetchStub(async (input) => {
      expect(String(input)).toBe("http://localhost:8000/v1/models");
      return new Response(
        JSON.stringify({
          data: [
            { id: "Qwen/Qwen2.5-7B-Instruct", owned_by: "vllm" },
            { id: "text-embedding-model", owned_by: "local" },
          ],
        }),
        { status: 200 },
      );
    });

    const { sink, rows } = makeFakeSink();
    const result = await refreshOpenAiCompatibleCatalog(
      "http://localhost:8000/v1",
      undefined,
      sink,
    );
    expect(isOk(result)).toBe(true);

    const completion = rows.find(
      (r) => r.modelId === "Qwen/Qwen2.5-7B-Instruct",
    );
    expect(completion?.provider).toBe("openai-compatible");
    expect(completion?.role).toBe("completion");
    expect(completion?.toolCalling).toBe(true);
    expect(completion?.metadata?.ownedBy).toBe("vllm");

    const embedding = rows.find((r) => r.modelId === "text-embedding-model");
    expect(embedding?.provider).toBe("openai-compatible");
    expect(embedding?.role).toBe("embedding");
    expect(embedding?.toolCalling).toBe(false);
  });

  test("returns Err for malformed /models payloads", async () => {
    installFetchStub(
      async () =>
        new Response(JSON.stringify({ data: [{ owned_by: "missing-id" }] }), {
          status: 200,
        }),
    );

    const { sink } = makeFakeSink();
    const result = await refreshOpenAiCompatibleCatalog(
      "http://localhost:8000/v1",
      undefined,
      sink,
    );

    expect(isErr(result)).toBe(true);
  });
});

describe("catalog staleness sweep", () => {
  const ollamaResponse = (names: string[]) =>
    new Response(JSON.stringify({ models: names.map((name) => ({ name })) }), {
      status: 200,
    });

  test("disables a model a later refresh no longer advertises", async () => {
    let current = ["alpha:1", "beta:1"];
    installFetchStub(async () => ollamaResponse(current));
    const { sink, rows } = makeFakeSink();

    await refreshOllamaCatalog("http://localhost:11434", sink);
    // Guarantee the second pass stamps a strictly later lastSeenAt.
    await Bun.sleep(5);
    current = ["alpha:1"]; // beta:1 vanished upstream
    await refreshOllamaCatalog("http://localhost:11434", sink);

    expect(rows.find((r) => r.modelId === "alpha:1")?.enabled).toBe(true);
    expect(rows.find((r) => r.modelId === "beta:1")?.enabled).toBe(false);
  });

  test("re-enables a model that re-appears in a later refresh", async () => {
    let current = ["alpha:1", "beta:1"];
    installFetchStub(async () => ollamaResponse(current));
    const { sink, rows } = makeFakeSink();

    await refreshOllamaCatalog("http://localhost:11434", sink);
    await Bun.sleep(5);
    current = ["alpha:1"];
    await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(rows.find((r) => r.modelId === "beta:1")?.enabled).toBe(false);

    await Bun.sleep(5);
    current = ["alpha:1", "beta:1"]; // beta came back
    await refreshOllamaCatalog("http://localhost:11434", sink);
    expect(rows.find((r) => r.modelId === "beta:1")?.enabled).toBe(true);
  });

  test("an empty discovery response disables nothing", async () => {
    let current = ["alpha:1", "beta:1"];
    installFetchStub(async () => ollamaResponse(current));
    const { sink, rows } = makeFakeSink();

    await refreshOllamaCatalog("http://localhost:11434", sink);
    await Bun.sleep(5);
    current = []; // transient empty list — must not wipe the provider
    await refreshOllamaCatalog("http://localhost:11434", sink);

    expect(rows.every((r) => r.enabled === true)).toBe(true);
  });
});
