import { describe, expect, test } from "bun:test";
import { okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import type { LlmModelRepository } from "@renkonos/storage";
import { resolveIngestionModels } from "./resolve-ingestion-models";

type DefaultRow = { modelId: string } | null;
type CatalogRow = { modelId: string; provider: string };
type FakeRepoOpts = {
  embeddingDefault?: string;
  completionDefault?: string;
  list?: CatalogRow[];
};
type ListFilter = { provider?: string };

const fakeRepo = (opts: FakeRepoOpts): LlmModelRepository =>
  ({
    getDefault: (_provider: string, role: "embedding" | "completion") =>
      okAsync<DefaultRow, Error>(
        role === "embedding"
          ? opts.embeddingDefault
            ? { modelId: opts.embeddingDefault }
            : null
          : opts.completionDefault
            ? { modelId: opts.completionDefault }
            : null,
      ),
    list: (filter?: ListFilter) =>
      okAsync(
        (opts.list ?? []).filter(
          (row) => !filter?.provider || row.provider === filter.provider,
        ),
      ),
  }) as unknown as LlmModelRepository;

const settings = (overrides = {}) => SettingsSchema.parse(overrides);

describe("resolveIngestionModels", () => {
  test("blocks when no embedding model resolves", async () => {
    const res = await resolveIngestionModels({
      llmModelRepo: fakeRepo({}),
      settings: settings(),
      request: { extractGraph: false },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("embedding_model_unset");
  });

  test("resolves embedding from the catalog default (no extraction)", async () => {
    const res = await resolveIngestionModels({
      llmModelRepo: fakeRepo({ embeddingDefault: "embeddinggemma:300m" }),
      settings: settings(),
      request: { extractGraph: false },
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.models.embeddingModel).toBe("embeddinggemma:300m");
  });

  test("blocks when extractGraph but no extraction model resolves", async () => {
    const res = await resolveIngestionModels({
      llmModelRepo: fakeRepo({ embeddingDefault: "embeddinggemma:300m" }),
      settings: settings(),
      request: { extractGraph: true },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("extraction_model_unset");
  });

  test("claude-cli extraction falls back to the provider's haiku default", async () => {
    const res = await resolveIngestionModels({
      llmModelRepo: fakeRepo({ embeddingDefault: "baai/bge-m3" }),
      settings: settings({
        inference: {
          completionProvider: "claude-cli",
          embeddingProvider: "openrouter",
        },
      }),
      request: { extractGraph: true },
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.models.extractionModel).toBe("haiku");
  });

  test("resolves both when extractGraph and catalog has both defaults", async () => {
    const res = await resolveIngestionModels({
      llmModelRepo: fakeRepo({
        embeddingDefault: "embeddinggemma:300m",
        completionDefault: "qwen2.5:7b",
      }),
      settings: settings(),
      request: { extractGraph: true },
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.models.embeddingModel).toBe("embeddinggemma:300m");
      expect(res.models.extractionModel).toBe("qwen2.5:7b");
    }
  });

  test("flags a requested embedding model that belongs to another provider", async () => {
    const res = await resolveIngestionModels({
      llmModelRepo: fakeRepo({
        list: [{ modelId: "text-embedding-3-small", provider: "openrouter" }],
      }),
      settings: settings(),
      request: {
        embeddingModel: "text-embedding-3-small", // ollama provider by default
        extractGraph: false,
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("embedding_model_provider_mismatch");
  });
});
