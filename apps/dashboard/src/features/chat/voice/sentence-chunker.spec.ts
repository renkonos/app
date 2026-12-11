import { describe, expect, it } from "bun:test";
import { flushRemainder, takeSentences } from "./sentence-chunker";

describe("takeSentences", () => {
  it("splits a buffer into complete sentences on terminal punctuation", () => {
    const { sentences } = takeSentences("Hello world. How are you? Fine! ", 0);
    expect(sentences).toEqual(["Hello world.", "How are you?", "Fine!"]);
  });

  it("leaves the trailing incomplete fragment unconsumed", () => {
    const full = "First sentence. Second one still going";
    const { sentences, consumed } = takeSentences(full, 0);
    expect(sentences).toEqual(["First sentence."]);
    // The fragment stays pending so it is never spoken early.
    expect(full.slice(consumed)).toBe("Second one still going");
  });

  it("does not split mid-buffer on a decimal or abbreviation", () => {
    // No whitespace after the dot → not a boundary yet.
    expect(takeSentences("Pi is 3.14", 0).sentences).toEqual([]);
    expect(takeSentences("See Dr.", 0).sentences).toEqual([]);
  });

  it("splits on newline runs (list items, headings)", () => {
    const { sentences } = takeSentences("- one\n- two\n", 0);
    expect(sentences).toEqual(["- one", "- two"]);
  });

  it("preserves order across incremental streaming takes", () => {
    const frames = [
      "The first. ",
      "The first. The second! ",
      "The first. The second! The third? ",
      "The first. The second! The third? A trailing bit",
    ];
    const spoken: string[] = [];
    let consumed = 0;
    for (const frame of frames) {
      const result = takeSentences(frame, consumed);
      spoken.push(...result.sentences);
      consumed = result.consumed;
    }
    spoken.push(...flushRemainder(frames.at(-1) as string, consumed));

    expect(spoken).toEqual([
      "The first.",
      "The second!",
      "The third?",
      "A trailing bit",
    ]);
  });

  it("emits nothing new when the buffer has not advanced past a boundary", () => {
    const full = "Half a sentence";
    let { sentences, consumed } = takeSentences(full, 0);
    expect(sentences).toEqual([]);
    ({ sentences, consumed } = takeSentences(full, consumed));
    expect(sentences).toEqual([]);
    expect(consumed).toBe(0);
  });

  it("splits long pending fragments on clause boundaries to lower TTFA", () => {
    const longClause =
      "When configuring your dev environment on a Mac, sidecars run via Docker.";
    const { sentences, consumed } = takeSentences(longClause.slice(0, 50), 0);
    expect(sentences).toEqual([
      "When configuring your dev environment on a Mac,",
    ]);
    expect(consumed).toBe(48);
  });
});

describe("flushRemainder", () => {
  it("emits the leftover fragment at stream end", () => {
    expect(flushRemainder("Done. Almost there", 6)).toEqual(["Almost there"]);
  });

  it("emits nothing when only whitespace remains", () => {
    expect(flushRemainder("All spoken.   ", 11)).toEqual([]);
  });
});
