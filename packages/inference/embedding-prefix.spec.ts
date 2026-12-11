import { describe, expect, test } from "bun:test";
import { applyEmbeddingPrefix } from "./embedding-prefix";

describe("applyEmbeddingPrefix", () => {
  test("nomic-embed-text uses search_query / search_document", () => {
    expect(applyEmbeddingPrefix("nomic-embed-text", "query", "hi")).toBe(
      "search_query: hi",
    );
    expect(
      applyEmbeddingPrefix("nomic-embed-text:latest", "document", "hi"),
    ).toBe("search_document: hi");
  });

  test("e5 family uses query: / passage:", () => {
    expect(
      applyEmbeddingPrefix("intfloat/multilingual-e5-large", "query", "x"),
    ).toBe("query: x");
    expect(applyEmbeddingPrefix("e5-base-v2", "document", "x")).toBe(
      "passage: x",
    );
  });

  test("EmbeddingGemma uses asymmetric task-typed prompts", () => {
    expect(applyEmbeddingPrefix("embeddinggemma:300m", "query", "q")).toBe(
      "task: search result | query: q",
    );
    expect(applyEmbeddingPrefix("embeddinggemma:300m", "document", "d")).toBe(
      "title: none | text: d",
    );
  });

  test("bge-m3 uses no prefix on either side (unlike v1.5)", () => {
    expect(applyEmbeddingPrefix("bge-m3", "query", "q")).toBe("q");
    expect(applyEmbeddingPrefix("bge-m3:latest", "document", "d")).toBe("d");
  });

  test("bge prefixes only the query side", () => {
    expect(applyEmbeddingPrefix("bge-base-en-v1.5", "query", "q")).toBe(
      "Represent this sentence for searching relevant passages: q",
    );
    expect(applyEmbeddingPrefix("bge-base-en-v1.5", "document", "d")).toBe("d");
  });

  test("is case-insensitive on the model id", () => {
    expect(applyEmbeddingPrefix("Nomic-Embed-Text", "query", "x")).toBe(
      "search_query: x",
    );
  });

  test("unknown models are embedded verbatim", () => {
    expect(applyEmbeddingPrefix("some-mystery-model", "query", "x")).toBe("x");
  });

  test("no inputType leaves the text unchanged even for a known model", () => {
    expect(applyEmbeddingPrefix("nomic-embed-text", undefined, "x")).toBe("x");
  });

  test("no model id leaves the text unchanged", () => {
    expect(applyEmbeddingPrefix(undefined, "query", "x")).toBe("x");
  });

  test("does not misfire on substrings (gemma chat model is not embeddinggemma)", () => {
    expect(applyEmbeddingPrefix("gemma2:9b", "query", "x")).toBe("x");
  });
});
