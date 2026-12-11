import { describe, expect, it } from "bun:test";
import { citationKey, verifyCitations } from "@renkonos/core";
import type { TextStreamPart, ToolSet } from "ai";
import { accumulatePart, type PartialTurn } from "./turn-accumulator";

const ARTIFACT = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

const emptyTurn = (): PartialTurn => ({
  text: "",
  toolCalls: [],
  citationTargets: new Set(),
});

const searchCall = (id: string): TextStreamPart<ToolSet> =>
  ({
    type: "tool-call",
    toolCallId: id,
    toolName: "artifact_search",
    input: { query: "ingestion queue" },
  }) as unknown as TextStreamPart<ToolSet>;

const searchResult = (
  id: string,
  results: unknown[],
): TextStreamPart<ToolSet> =>
  ({
    type: "tool-result",
    toolCallId: id,
    toolName: "artifact_search",
    output: { results },
  }) as unknown as TextStreamPart<ToolSet>;

const hit = (chunkIndex: number, content = "…") => ({
  artifactId: ARTIFACT,
  artifactTitle: "Design notes",
  artifactType: "markdown",
  chunkId: "3f2504e0-4f89-41d3-9a0c-0305e82c3399",
  chunkIndex,
  content,
});

describe("accumulatePart citation targets", () => {
  it("records what a tool result entitles the turn to cite", () => {
    const partial = emptyTurn();
    accumulatePart(partial, searchCall("call-1"));
    accumulatePart(partial, searchResult("call-1", [hit(4), hit(7)]));
    expect([...partial.citationTargets].sort()).toEqual([
      `${ARTIFACT}#4`,
      `${ARTIFACT}#7`,
    ]);
  });

  it("keeps targets from results too large to persist in full", () => {
    const partial = emptyTurn();
    accumulatePart(partial, searchCall("call-1"));
    // Well past MAX_PERSISTED_TOOL_OUTPUT_CHARS, so the stored copy truncates.
    accumulatePart(
      partial,
      searchResult("call-1", [hit(4, "x".repeat(20_000))]),
    );
    const stored = partial.toolCalls[0]?.output as { truncated?: boolean };
    expect(stored.truncated).toBe(true);
    expect(
      partial.citationTargets.has(
        citationKey({ artifactId: ARTIFACT, chunkIndex: 4 }),
      ),
    ).toBe(true);
  });

  it("pairs bare chunk rows with the artifact id from the call's input", () => {
    const partial = emptyTurn();
    accumulatePart(partial, {
      type: "tool-call",
      toolCallId: "call-2",
      toolName: "artifact_get_chunks",
      input: { artifactId: ARTIFACT, fromChunk: 2 },
    } as unknown as TextStreamPart<ToolSet>);
    accumulatePart(partial, {
      type: "tool-result",
      toolCallId: "call-2",
      toolName: "artifact_get_chunks",
      output: {
        found: true,
        chunkCount: 9,
        chunks: [{ id: "c", index: 2, content: "…", span: null }],
      },
    } as unknown as TextStreamPart<ToolSet>);
    expect([...partial.citationTargets]).toEqual([`${ARTIFACT}#2`]);
  });

  it("leaves an answer citing a retrieved chunk intact, and drops the rest", () => {
    const partial = emptyTurn();
    accumulatePart(partial, searchCall("call-1"));
    accumulatePart(partial, searchResult("call-1", [hit(4)]));
    const verdict = verifyCitations(
      `Real [[cite:${ARTIFACT}#4]] and invented [[cite:${ARTIFACT}#41]].`,
      partial.citationTargets,
    );
    expect(verdict.text).toBe(`Real [[cite:${ARTIFACT}#4]] and invented.`);
    expect(verdict.dropped).toHaveLength(1);
  });
});
