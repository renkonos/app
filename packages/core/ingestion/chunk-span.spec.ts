import { describe, expect, it } from "bun:test";
import { readChunkSpan } from "./chunk-span";

describe("readChunkSpan", () => {
  it("reads the span the ingestion service persists on chunk metadata", () => {
    expect(
      readChunkSpan({
        kind: "prose",
        headingPath: ["Intro"],
        startOffset: 120,
        endOffset: 480,
        overlapChars: 40,
      }),
    ).toEqual({ startOffset: 120, endOffset: 480, overlapChars: 40 });
  });

  it("returns null for chunks ingested before spans were recorded", () => {
    expect(readChunkSpan({ kind: "prose" })).toBeNull();
    expect(readChunkSpan({})).toBeNull();
    expect(readChunkSpan(undefined)).toBeNull();
  });

  it("returns null rather than a wrong highlight for malformed offsets", () => {
    expect(
      readChunkSpan({ startOffset: -1, endOffset: 10, overlapChars: 0 }),
    ).toBeNull();
    expect(
      readChunkSpan({ startOffset: "120", endOffset: 480, overlapChars: 0 }),
    ).toBeNull();
  });
});
