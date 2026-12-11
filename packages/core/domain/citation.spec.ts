import { describe, expect, it } from "bun:test";
import {
  formatCitation,
  parseCitations,
  replaceCitations,
  stripCitations,
} from "./citation";

const A = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const B = "3f2504e0-4f89-41d3-9a0c-0305e82c3302";

describe("parseCitations", () => {
  it("reads artifact id and chunk index out of a marker", () => {
    expect(
      parseCitations(
        `The queue drains in order.${formatCitation({ artifactId: A, chunkIndex: 4 })}`,
      ),
    ).toEqual([{ artifactId: A, chunkIndex: 4, raw: `[[cite:${A}#4]]` }]);
  });

  it("finds every marker across repeated calls (no shared lastIndex)", () => {
    const text = `one [[cite:${A}#0]] two [[cite:${B}#12]]`;
    expect(parseCitations(text)).toHaveLength(2);
    expect(parseCitations(text)).toHaveLength(2);
  });

  it("keeps duplicates, so a repeated source still counts twice", () => {
    expect(parseCitations(`a [[cite:${A}#1]] b [[cite:${A}#1]]`)).toHaveLength(
      2,
    );
  });

  it("tolerates whitespace inside the marker and normalizes id case", () => {
    const refs = parseCitations(`x [[cite: ${A.toUpperCase()} # 7 ]]`);
    expect(refs).toEqual([
      {
        artifactId: A,
        chunkIndex: 7,
        raw: `[[cite: ${A.toUpperCase()} # 7 ]]`,
      },
    ]);
  });

  it("ignores malformed markers rather than guessing at them", () => {
    expect(parseCitations("[[cite:not-a-uuid#1]]")).toEqual([]);
    expect(parseCitations(`[[cite:${A}]]`)).toEqual([]);
    expect(parseCitations(`[[cite:${A}#]]`)).toEqual([]);
    expect(parseCitations(`[cite:${A}#1]`)).toEqual([]);
  });
});

describe("stripCitations", () => {
  it("leaves prose that reads cleanly", () => {
    expect(
      stripCitations(
        `Ingestion is idempotent [[cite:${A}#2]]. It dedupes by hash [[cite:${B}#0]].`,
      ),
    ).toBe("Ingestion is idempotent. It dedupes by hash.");
  });

  it("is a no-op on text without markers", () => {
    expect(stripCitations("plain answer")).toBe("plain answer");
  });
});

describe("replaceCitations", () => {
  it("rewrites each marker from its parsed reference", () => {
    expect(
      replaceCitations(`a [[cite:${A}#3]] b`, (ref) => `<${ref.chunkIndex}>`),
    ).toBe("a <3> b");
  });
});
