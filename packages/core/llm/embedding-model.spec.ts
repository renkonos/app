import { describe, expect, test } from "bun:test";

import {
  type CorpusModel,
  EmbeddingModelMismatchError,
  embeddingModelMismatch,
  resolveActiveEmbeddingModel,
} from "./embedding-model";

const corpus = (...entries: [string, number][]): CorpusModel[] =>
  entries.map(([model, count]) => ({ model, count }));

describe("resolveActiveEmbeddingModel", () => {
  test("the corpus outranks both the recorded claim and config", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: corpus(["bge-m3", 400]),
      recorded: "nomic-embed-text",
      configured: "mxbai-embed-large",
    });

    expect(active).toEqual({
      model: "bge-m3",
      source: "corpus",
      strandedModels: [],
    });
  });

  test("falls back to the recorded model when nothing is embedded yet", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: [],
      recorded: "bge-m3",
      configured: "mxbai-embed-large",
    });

    expect(active).toEqual({
      model: "bge-m3",
      source: "recorded",
      strandedModels: [],
    });
  });

  test("a fresh workspace takes the configured default", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: [],
      recorded: null,
      configured: "bge-m3",
    });

    expect(active).toEqual({
      model: "bge-m3",
      source: "configured",
      strandedModels: [],
    });
  });

  test("zero-count rows are not evidence of a corpus", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: corpus(["bge-m3", 0]),
      recorded: null,
      configured: "mxbai-embed-large",
    });

    expect(active.source).toBe("configured");
    expect(active.model).toBe("mxbai-embed-large");
  });

  test("a mixed corpus picks the majority and strands the rest", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: corpus(["nomic-embed-text", 12], ["bge-m3", 900], ["gte", 40]),
      recorded: null,
      configured: "bge-m3",
    });

    expect(active.model).toBe("bge-m3");
    expect(active.source).toBe("corpus");
    expect(active.strandedModels).toEqual(["gte", "nomic-embed-text"]);
  });

  test("does not mutate the caller's corpus array while sorting", () => {
    const input = corpus(["nomic-embed-text", 1], ["bge-m3", 99]);
    resolveActiveEmbeddingModel({
      corpus: input,
      recorded: null,
      configured: "bge-m3",
    });

    expect(input.map((c) => c.model)).toEqual(["nomic-embed-text", "bge-m3"]);
  });
});

describe("embeddingModelMismatch", () => {
  const args = { workspaceId: "ws-1", configuredModel: "mxbai-embed-large" };

  test("flags a corpus that config no longer matches", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: corpus(["bge-m3", 400]),
      recorded: null,
      configured: args.configuredModel,
    });

    const err = embeddingModelMismatch(active, args);

    expect(err).toBeInstanceOf(EmbeddingModelMismatchError);
    expect(err?.corpusModel).toBe("bge-m3");
    expect(err?.configuredModel).toBe("mxbai-embed-large");
    expect(err?.message).toContain("bun run db:reembed");
  });

  test("stays silent when config agrees with the corpus", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: corpus(["mxbai-embed-large", 400]),
      recorded: null,
      configured: args.configuredModel,
    });

    expect(embeddingModelMismatch(active, args)).toBeNull();
  });

  test("an empty corpus cannot mismatch, however stale the recorded claim", () => {
    const active = resolveActiveEmbeddingModel({
      corpus: [],
      recorded: "bge-m3",
      configured: args.configuredModel,
    });

    expect(embeddingModelMismatch(active, args)).toBeNull();
  });
});
