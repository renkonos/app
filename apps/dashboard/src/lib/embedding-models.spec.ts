import { describe, expect, test } from "bun:test";
import { EMBEDDING_DIMENSION } from "@renkonos/core";
import type { LlmModelDto } from "~/server/services";
import { filterEmbeddingModelsForProvider } from "./embedding-models";

type ModelInput = Pick<
  LlmModelDto,
  "provider" | "modelId" | "role" | "embeddingDim" | "enabled"
>;

const model = (input: ModelInput): LlmModelDto => ({
  id: input.modelId,
  provider: input.provider,
  modelId: input.modelId,
  displayName: input.modelId,
  role: input.role,
  contextLength: null,
  embeddingDim: input.embeddingDim,
  toolCalling: true,
  enabled: input.enabled,
  isDefault: false,
  metadata: {},
  lastSeenAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

describe("filterEmbeddingModelsForProvider", () => {
  test("keeps embedding models matching the configured dimension, excludes others", () => {
    const rows = [
      model({
        provider: "ollama",
        modelId: "bge-m3:latest",
        role: "embedding",
        embeddingDim: EMBEDDING_DIMENSION,
        enabled: true,
      }),
      // wrong-width embedder (e.g. nomic 768 under a 1024 corpus): must be hidden
      model({
        provider: "ollama",
        modelId: "nomic-embed-text:latest",
        role: "embedding",
        embeddingDim: EMBEDDING_DIMENSION - 256,
        enabled: true,
      }),
      model({
        provider: "ollama",
        modelId: "deepseek-coder:33b",
        role: "completion",
        embeddingDim: null,
        enabled: true,
      }),
    ];

    expect(
      filterEmbeddingModelsForProvider(rows, "ollama").map((m) => m.modelId),
    ).toEqual(["bge-m3:latest"]);
  });

  test("does not fall back to completion models", () => {
    const rows = [
      model({
        provider: "ollama",
        modelId: "deepseek-coder:33b",
        role: "completion",
        embeddingDim: null,
        enabled: true,
      }),
    ];

    expect(filterEmbeddingModelsForProvider(rows, "ollama")).toEqual([]);
  });
});
