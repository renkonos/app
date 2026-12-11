import { describe, expect, test } from "bun:test";
import type { Settings } from "@renkonos/core";
import {
  embeddingModelLabel,
  embeddingModelPlaceholder,
  resolveEmbeddingProvider,
} from "./embedding-provider-display";

type Inference = Settings["inference"];

const inference = (over: Partial<Inference>): Inference =>
  ({ provider: "ollama", ...over }) as Inference;

describe("resolveEmbeddingProvider", () => {
  test("prefers the per-task embedding override", () => {
    expect(
      resolveEmbeddingProvider(
        inference({ provider: "ollama", embeddingProvider: "openrouter" }),
      ),
    ).toBe("openrouter");
  });

  test("falls back to the default provider, then ollama", () => {
    expect(
      resolveEmbeddingProvider(inference({ provider: "openrouter" })),
    ).toBe("openrouter");
    expect(resolveEmbeddingProvider(undefined)).toBe("ollama");
  });
});

describe("embeddingModelLabel", () => {
  test("returns the configured model per known provider", () => {
    expect(
      embeddingModelLabel(
        inference({
          provider: "openrouter",
          openrouter: { embeddingModel: "text-embedding-3-small" },
        }),
      ),
    ).toBe("text-embedding-3-small");
  });

  test("does not throw on an unknown provider (server/client skew)", () => {
    // The crash this guards: a server emits a provider the compiled client
    // doesn't know, and a poll re-render runs the match.
    const skewed = inference({ provider: "some-future-provider" as never });
    expect(() => embeddingModelLabel(skewed)).not.toThrow();
    expect(embeddingModelLabel(skewed)).toBe("—");
  });

  test("does not throw on undefined inference", () => {
    expect(() => embeddingModelLabel(undefined)).not.toThrow();
  });
});

describe("embeddingModelPlaceholder", () => {
  test("uses per-provider defaults", () => {
    expect(embeddingModelPlaceholder(inference({ provider: "ollama" }))).toBe(
      "nomic-embed-text:latest",
    );
  });

  test("does not throw on an unknown provider", () => {
    const skewed = inference({ provider: "weird" as never });
    expect(() => embeddingModelPlaceholder(skewed)).not.toThrow();
    expect(embeddingModelPlaceholder(skewed)).toBe("text-embedding-model");
  });
});
