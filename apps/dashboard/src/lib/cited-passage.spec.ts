import { describe, expect, test } from "bun:test";
import { findPassage, parsePassageHash, passageHash } from "./cited-passage";

const shownPart = (shown: string, passage: string): string | undefined => {
  const span = findPassage(shown, passage);
  return span && shown.slice(span.start, span.end);
};

describe("passage hash", () => {
  test("round-trips, and ignores any other hash", () => {
    expect(parsePassageHash(passageHash(0))).toBe(0);
    expect(parsePassageHash(passageHash(12))).toBe(12);
    expect(parsePassageHash("")).toBeUndefined();
    expect(parsePassageHash("passage-x")).toBeUndefined();
  });
});

describe("findPassage", () => {
  test("finds a verbatim passage", () => {
    expect(shownPart("One. Two two. Three.", "Two two.")).toBe("Two two");
  });

  test("ignores whitespace that the chunker normalized", () => {
    expect(shownPart("a\n \n\nFirst  line\nnext", "First line\n\nnext")).toBe(
      "First  line\nnext",
    );
  });

  test("matches rendered Markdown, without its links, lists and fences", () => {
    const passage = [
      "## Next *steps*",
      "1. Read the [runbook](https://example.com/run) ![chart](c.png)",
      "- [x] Page **Ada**",
      "```ts",
      "const a = 1;",
      "```",
    ].join("\n");
    const shown =
      "IntroNext stepsRead the runbook Page Adaconst a = 1;Then more";
    expect(shownPart(shown, passage)).toBe(
      "Next stepsRead the runbook Page Adaconst a = 1",
    );
  });

  test("matches a passage that begins and ends inside a link target", () => {
    expect(
      shownPart(
        "See the guide for the full list of steps and the plan.",
        "ple.com/guide) for the full list of steps and the [plan](https://exa",
      ),
    ).toBe("for the full list of steps and the plan");
  });

  test("matches the raw view, link targets included", () => {
    const passage = "Read the [runbook](https://example.com/run) now";
    expect(shownPart(`Intro. ${passage}. End.`, passage)).toBe(passage);
  });

  test("falls back to the two ends when the middle renders differently", () => {
    const head = "The outage began when the primary database lost its quorum";
    const tail = "and every customer was told about it before the end of day";
    expect(
      shownPart(
        `Before. ${head} [diagram] ${tail}. After.`,
        `${head}\n\ngraph TD\n\n${tail}`,
      ),
    ).toBe(`${head} [diagram] ${tail}`);
  });

  test("counts offsets in UTF-16 units", () => {
    expect(shownPart("🙂 𝒳 début fin", "𝒳 début")).toBe("𝒳 début");
  });

  test("finds nothing for foreign or empty text", () => {
    expect(findPassage("Some text", "Other words")).toBeUndefined();
    expect(findPassage("Some text", "---")).toBeUndefined();
  });
});
