import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";
import {
  ARTIFACT_REFERENCE_PART,
  artifactReferencePart,
  isArtifactReferencePart,
  readArtifactReferences,
  stripArtifactReferenceParts,
} from "./artifact-reference-part";

const ref = { artifactId: "a1", title: "repo/src/index.ts" };

const userMessage = (parts: UIMessage["parts"]): UIMessage =>
  ({ id: "m1", role: "user", parts }) as UIMessage;

describe("artifact reference parts", () => {
  test("build → read round-trips the reference", () => {
    const msg = userMessage([
      artifactReferencePart(ref) as unknown as UIMessage["parts"][number],
      { type: "text", text: "summarize this" },
    ]);
    expect(readArtifactReferences(msg)).toEqual([ref]);
  });

  test("readArtifactReferences ignores malformed data parts", () => {
    const msg = userMessage([
      {
        type: ARTIFACT_REFERENCE_PART,
        data: { nope: 1 },
      } as unknown as UIMessage["parts"][number],
      { type: "text", text: "hi" },
    ]);
    expect(readArtifactReferences(msg)).toEqual([]);
  });

  test("isArtifactReferencePart discriminates", () => {
    expect(isArtifactReferencePart(artifactReferencePart(ref))).toBe(true);
    expect(isArtifactReferencePart({ type: "text" })).toBe(false);
  });

  test("stripArtifactReferenceParts removes only reference parts", () => {
    const msg = userMessage([
      artifactReferencePart(ref) as unknown as UIMessage["parts"][number],
      { type: "text", text: "keep me" },
    ]);
    const stripped = stripArtifactReferenceParts(msg);
    expect(stripped.parts).toHaveLength(1);
    expect(stripped.parts[0]).toEqual({ type: "text", text: "keep me" });
  });

  test("stripArtifactReferenceParts returns the same message when none present", () => {
    const msg = userMessage([{ type: "text", text: "no refs" }]);
    expect(stripArtifactReferenceParts(msg)).toBe(msg);
  });
});
