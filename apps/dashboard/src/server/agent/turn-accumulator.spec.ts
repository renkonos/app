import { describe, expect, it } from "bun:test";
import { citationKey, verifyCitations } from "@renkonos/core";
import type { StreamChunk } from "@tanstack/ai";
import {
  foldChunk,
  newPartialTurn,
  type PartialTurn,
} from "./turn-accumulator";

const ARTIFACT = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

const chunk = (value: object): StreamChunk => value as StreamChunk;

const foldCall = (
  partial: PartialTurn,
  toolCallId: string,
  toolCallName: string,
  input: object,
) => {
  foldChunk(
    partial,
    chunk({ type: "TOOL_CALL_START", toolCallId, toolCallName }),
  );
  foldChunk(partial, chunk({ type: "TOOL_CALL_END", toolCallId, input }));
};

const foldResult = (
  partial: PartialTurn,
  toolCallId: string,
  output: object,
  tanstack: object = {},
) =>
  foldChunk(
    partial,
    chunk({
      type: "TOOL_CALL_RESULT",
      toolCallId,
      content: JSON.stringify(output),
      metadata: { tanstack },
    }),
  );

const foldSearch = (partial: PartialTurn, results: object[]) => {
  foldCall(partial, "call-1", "artifact_search", { query: "ingestion queue" });
  foldResult(partial, "call-1", { results });
};

const hit = (chunkIndex: number, content = "…") => ({
  artifactId: ARTIFACT,
  artifactTitle: "Design notes",
  artifactType: "markdown",
  chunkId: "3f2504e0-4f89-41d3-9a0c-0305e82c3399",
  chunkIndex,
  content,
});

describe("foldChunk citation targets", () => {
  it("records what a tool result entitles the turn to cite", () => {
    const partial = newPartialTurn();
    foldSearch(partial, [hit(4), hit(7)]);
    expect([...partial.citationTargets].sort()).toEqual([
      `${ARTIFACT}#4`,
      `${ARTIFACT}#7`,
    ]);
  });

  it("keeps targets from results too large to persist in full", () => {
    const partial = newPartialTurn();
    // Well past MAX_PERSISTED_TOOL_OUTPUT_CHARS, so the stored copy truncates.
    foldSearch(partial, [hit(4, "x".repeat(20_000))]);
    const stored = partial.toolCalls[0]?.output as { truncated?: boolean };
    expect(stored.truncated).toBe(true);
    expect(
      partial.citationTargets.has(
        citationKey({ artifactId: ARTIFACT, chunkIndex: 4 }),
      ),
    ).toBe(true);
  });

  it("pairs bare chunk rows with the artifact id from the call's input", () => {
    const partial = newPartialTurn();
    foldCall(partial, "call-2", "artifact_get_chunks", {
      artifactId: ARTIFACT,
      fromChunk: 2,
    });
    foldResult(partial, "call-2", {
      found: true,
      chunkCount: 9,
      chunks: [{ id: "c", index: 2, content: "…", span: null }],
    });
    expect([...partial.citationTargets]).toEqual([`${ARTIFACT}#2`]);
  });

  it("leaves an answer citing a retrieved chunk intact, and drops the rest", () => {
    const partial = newPartialTurn();
    foldSearch(partial, [hit(4)]);
    const verdict = verifyCitations(
      `Real [[cite:${ARTIFACT}#4]] and invented [[cite:${ARTIFACT}#41]].`,
      partial.citationTargets,
    );
    expect(verdict.text).toBe(`Real [[cite:${ARTIFACT}#4]] and invented.`);
    expect(verdict.dropped).toHaveLength(1);
  });
});

describe("foldChunk tool outcomes", () => {
  const settled = (output: object, tanstack: object) => {
    const partial = newPartialTurn();
    foldCall(partial, "c", "artifact_search", { query: "x" });
    foldResult(partial, "c", output, tanstack);
    return partial.toolCalls[0];
  };

  it("keeps a failed tool's own message", () => {
    expect(settled({ error: "boom" }, { state: "output-error" })).toMatchObject(
      { state: "error", errorText: "boom" },
    );
  });

  it("tells a denied call from a failed one", () => {
    expect(
      settled(
        { error: "User declined tool execution" },
        { state: "output-error", toolResultOutcome: "denied" },
      ),
    ).toMatchObject({ state: "denied" });
  });
});
