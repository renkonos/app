import { describe, expect, test } from "bun:test";
import { QueryTraceSchema } from "./query-trace";

const base = {
  id: "00000000-0000-4000-8000-000000000001",
  traceId: "turn-abc",
  workspaceId: "00000000-0000-4000-8000-000000000002",
  createdAt: new Date(),
};

describe("QueryTraceSchema", () => {
  test("parses a retrieval event with per-branch + rerank scores", () => {
    const parsed = QueryTraceSchema.parse({
      ...base,
      kind: "retrieval",
      query: "who owns project x",
      payload: {
        kind: "retrieval",
        hits: [
          {
            chunkId: "00000000-0000-4000-8000-000000000010",
            distance: 0.21,
            lexicalScore: 0.8,
            graphScore: 0.5,
            rerankScore: 0.93,
          },
        ],
        embeddingModel: "bge-m3",
        latencyMs: 42,
      },
    });
    expect(parsed.kind).toBe("retrieval");
    if (parsed.payload.kind === "retrieval")
      expect(parsed.payload.hits[0]?.rerankScore).toBe(0.93);
  });

  test("accepts a null distance for a lexical/graph-only hit", () => {
    const parsed = QueryTraceSchema.parse({
      ...base,
      kind: "retrieval",
      query: "who owns project x",
      payload: {
        kind: "retrieval",
        hits: [
          {
            chunkId: "00000000-0000-4000-8000-000000000010",
            distance: null,
            lexicalScore: 0.8,
          },
        ],
        embeddingModel: "bge-m3",
        latencyMs: 42,
      },
    });
    if (parsed.payload.kind === "retrieval")
      expect(parsed.payload.hits[0]?.distance).toBeNull();
  });

  test("parses a generation event and defaults a missing query to null", () => {
    const parsed = QueryTraceSchema.parse({
      ...base,
      kind: "generation",
      payload: {
        kind: "generation",
        model: "qwen2.5:7b",
        promptHash: "deadbeef",
        answer: "Alan owns Project X.",
        latencyMs: null,
      },
    });
    expect(parsed.query).toBeNull();
    if (parsed.payload.kind === "generation")
      expect(parsed.payload.answer).toBe("Alan owns Project X.");
  });

  test("rejects a payload whose kind does not match the union", () => {
    expect(() =>
      QueryTraceSchema.parse({
        ...base,
        kind: "retrieval",
        payload: { kind: "nonsense" },
      }),
    ).toThrow();
  });
});
