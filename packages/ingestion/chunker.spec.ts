import { describe, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { TextChunker } from "./chunker";

function isWordCharAt(text: string, index: number): boolean {
  const ch = text[index];
  return ch !== undefined && /\w/.test(ch);
}

// Heuristic proxy for "not torn mid-word": the chunk's leading word token
// must occur, verbatim, at a real word boundary somewhere in the source
// (start-of-string or preceded by a non-word char). A truncated fragment
// (e.g. "ext" sliced out of "context") would not independently satisfy
// this for our corpus of distinct, longer words.
function leadingTokenAtWordBoundary(source: string, chunk: string): boolean {
  const match = chunk.match(/^\w+/);
  if (!match) return true; // chunk doesn't start with a word char at all
  const token = match[0];
  let idx = source.indexOf(token);
  while (idx !== -1) {
    if (idx === 0 || !isWordCharAt(source, idx - 1)) return true;
    idx = source.indexOf(token, idx + 1);
  }
  return false;
}

describe("TextChunker", () => {
  test("chunks text by character limit", () => {
    const chunker = new TextChunker({ chunkSize: 10, chunkOverlap: 0 });
    const text = "abcdefghij klmnopqrst";
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      const chunks = result.value;
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks[0]).toBe("abcdefghij");
    }
  });

  test("respects chunk overlap", () => {
    const chunker = new TextChunker({ chunkSize: 10, chunkOverlap: 5 });
    const text = "abcdefghij klmnopqrst";
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      const chunks = result.value;
      // First chunk: abcdefghij
      // Second chunk starts with overlap of 5: fghij ...
      expect(chunks[1]?.startsWith("fghij")).toBe(true);
    }
  });

  test("handles empty text", () => {
    const chunker = new TextChunker();
    const result = chunker.chunk("");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual([]);
    }
  });

  test("chunks markdown by headers", () => {
    const chunker = new TextChunker({ chunkSize: 40, chunkOverlap: 0 });
    const text =
      "# Header 1\nSection 1 content.\n## Header 2\nSection 2 content.";
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      const chunks = result.value;
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks[0]).toContain("# Header 1");
      // Ensure second chunk starts with the next header
      expect(chunks[1]).toContain("## Header 2");
    }
  });

  test("recursive splitting works for large text without separators", () => {
    const chunker = new TextChunker({ chunkSize: 5, chunkOverlap: 2 });
    const text = "abcdefghijk";
    const result = chunker.chunk(text);

    // abcde
    // de fgh
    // gh ijk
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      const chunks = result.value;
      expect(chunks.length).toBeGreaterThan(2);
      expect(chunks[0]).toBe("abcde");
    }
  });

  // --- Markdown-aware tests --------------------------------------------

  test("packs multiple paragraphs into one chunk when they fit", () => {
    const chunker = new TextChunker({ chunkSize: 200, chunkOverlap: 0 });
    const text = "First paragraph.\n\nSecond paragraph.\n\nThird paragraph.";
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.length).toBe(1);
      expect(result.value[0]).toContain("First paragraph.");
      expect(result.value[0]).toContain("Third paragraph.");
    }
  });

  test("keeps code fence atomic — never splits inside ```", () => {
    const chunker = new TextChunker({ chunkSize: 80, chunkOverlap: 0 });
    const text = [
      "Some prose preceding the snippet.",
      "",
      "```typescript",
      "function calculate(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "```",
      "",
      "And more prose after.",
    ].join("\n");
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const chunks = result.value;
    const fenceChunk = chunks.find((c) => c.includes("```typescript"));
    expect(fenceChunk).toBeDefined();
    // Two ``` markers = opening and closing in the same chunk.
    expect((fenceChunk?.match(/```/g) ?? []).length).toBe(2);
  });

  test("oversize code fence becomes its own chunk rather than tearing", () => {
    const chunker = new TextChunker({ chunkSize: 50, chunkOverlap: 0 });
    const codeBody = "x = 1;\n".repeat(20); // ~140 chars
    const text = `Intro.\n\n\`\`\`\n${codeBody}\`\`\`\n\nOutro.`;
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const chunks = result.value;
    const fenceChunk = chunks.find((c) => c.includes("```"));
    expect(fenceChunk).toBeDefined();
    expect((fenceChunk?.match(/```/g) ?? []).length).toBe(2);
    // Legitimately exceeds chunkSize — tearing the fence would be worse.
    expect(fenceChunk?.length ?? 0).toBeGreaterThan(50);
  });

  test("headings start a new block even without a blank line", () => {
    const chunker = new TextChunker({ chunkSize: 30, chunkOverlap: 0 });
    const text =
      "## First section\nFirst body content.\n## Second section\nSecond body.";
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const chunks = result.value;
    const firstSection = chunks.find((c) => c.includes("## First section"));
    const secondSection = chunks.find((c) => c.includes("## Second section"));
    expect(firstSection).toBeDefined();
    expect(secondSection).toBeDefined();
    // They aren't fused into one oversize chunk.
    expect(firstSection).not.toBe(secondSection);
  });

  // --- Overlap correctness (M6.1) ---------------------------------------
  //
  // Property test: over a corpus of prose/markdown fixtures and a matrix of
  // chunkSize/chunkOverlap, every chunk must (1) balance its ``` fences and
  // (2) never begin mid-word. chunkSize is kept well above each fixture's
  // individual block size so the run stays on the block-overlap path
  // (#startNewChunk) — the char-recursive separator-ladder fallback is a
  // separate concern (M6.2) and isn't exercised here.

  const proseFixture = [
    "The kaleidoscope revealed an unexpectedly geographical pattern.",
    "",
    "Brainstorming sessions often produce a spontaneously transformative idea.",
    "",
    "Notwithstanding the labyrinthine instructions, the outcome was magnificent.",
    "",
    "A vulnerability disclosure requires careful, wholehearted reconciliation.",
  ].join("\n");

  const markdownFenceFixture = [
    "# Overview",
    "This document describes the encyclopedia of configuration options.",
    "",
    "```typescript",
    "function calculate(alpha: number, beta: number): number {",
    "  return alpha + beta;",
    "}",
    "```",
    "",
    "After the snippet, a perpendicular discussion of edge cases follows.",
    "",
    "```json",
    '{ "questionable": true, "reconciliation": false }',
    "```",
    "",
    "Finally, a concluding paragraph about understandable design choices.",
  ].join("\n");

  const longParagraphFixture = [
    "Alphabetical cardiovascular delightfully encyclopedia fascinatingly",
    "geographical hospitality illustration juxtaposition kaleidoscope",
    "labyrinthine magnificent obfuscation perpendicular questionable",
  ].join("\n\n"); // separate blocks — each fits chunkSize; overlap triggers #startNewChunk

  const fixtures = [proseFixture, markdownFenceFixture, longParagraphFixture];

  const paramMatrix: Array<{ chunkSize: number; chunkOverlap: number }> = [
    { chunkSize: 150, chunkOverlap: 10 },
    { chunkSize: 150, chunkOverlap: 40 },
    { chunkSize: 250, chunkOverlap: 60 },
    { chunkSize: 400, chunkOverlap: 100 },
  ];

  const fenceMarkerCount = (chunk: string): number =>
    (chunk.match(/```/g) ?? []).length;

  for (const fixture of fixtures) {
    for (const { chunkSize, chunkOverlap } of paramMatrix) {
      test(`fence-balanced and word-safe: size=${chunkSize} overlap=${chunkOverlap} fixture="${fixture.slice(0, 20)}..."`, () => {
        const chunker = new TextChunker({ chunkSize, chunkOverlap });
        const result = chunker.chunk(fixture);

        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;

        for (const chunk of result.value) {
          expect(fenceMarkerCount(chunk) % 2).toBe(0);
          expect(leadingTokenAtWordBoundary(fixture, chunk)).toBe(true);
        }
      });
    }
  }

  test("overlap dropped rather than tearing a fence when the naive cut lands inside it", () => {
    // paragraph1 flushes alone; the fence flushes as its own chunk (prose
    // tail + fence); paragraph2 then pulls overlap from the fence chunk's
    // tail. chunkOverlap (15) is well inside the ~40-char fence, so a naive
    // slice(-15) would land mid-fence.
    const text = [
      "Intro paragraph that is short.",
      "",
      "```js",
      "const x = 1;",
      "```",
      "",
      "Outro paragraph that follows the snippet.",
    ].join("\n");
    const chunker = new TextChunker({ chunkSize: 45, chunkOverlap: 15 });
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    for (const chunk of result.value) {
      expect(fenceMarkerCount(chunk) % 2).toBe(0);
    }
  });

  test("overlap snaps forward to a word boundary instead of starting mid-word", () => {
    const text = [
      "Supercalifragilisticexpialidocious is the first paragraph here.",
      "",
      "Second paragraph follows after the break.",
    ].join("\n");
    // First paragraph (63 chars) fits its own chunk at size 70; combined
    // with the second paragraph it overflows, forcing a flush + overlap.
    // A naive slice(-10) of the flushed chunk ("raph here.") would tear
    // "paragraph" in half.
    const chunker = new TextChunker({ chunkSize: 70, chunkOverlap: 10 });
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const chunks = result.value;
    expect(chunks[0]).toBe(
      "Supercalifragilisticexpialidocious is the first paragraph here.",
    );
    const second = chunks[1];
    expect(second).toBeDefined();
    if (!second) return;
    // Snapped past the torn "raph" fragment to the boundary right after
    // "paragraph" — never begins mid-word.
    expect(second.trimStart().startsWith("here.")).toBe(true);
    expect(leadingTokenAtWordBoundary(text, second)).toBe(true);
  });
});

describe("TextChunker sentence-boundary fallback", () => {
  test("oversize prose splits at sentence boundaries, never mid-sentence", () => {
    // Single block ~3.5x chunkSize with no newlines — the ladder falls
    // through "\n" to the sentence separators before the word split.
    const text = [
      "The quick brown fox jumps over the lazy dog.",
      "Does the marmot ever wonder why?",
      "Absolutely magnificent weather again today!",
      "Every sentence here fits within a single chunk.",
      "Punctuation must stay with its own sentence.",
      "Chunk boundaries land after terminal punctuation marks every time.",
    ].join(" ");
    const chunker = new TextChunker({ chunkSize: 80, chunkOverlap: 0 });
    const result = chunker.chunk(text);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const chunks = result.value;
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      // Every split lands after ./!/? — punctuation stays on the left chunk.
      expect(chunk.trimEnd()).toMatch(/[.!?]$/);
      // And the next chunk begins at a sentence start, never mid-sentence.
      expect(leadingTokenAtWordBoundary(text, chunk)).toBe(true);
    }
  });
});

// --- Chunk offsets + heading path (M6.3) -----------------------------
//
// Every chunk records {kind, headingPath, startOffset, endOffset, overlapChars}
// against the source text. The offsets describe the NON-OVERLAP body and
// must satisfy, for clean markdown (blocks separated by \n\n, no edge
// whitespace — what Turndown emits):
//
//   source.slice(startOffset, endOffset) === content.slice(overlapChars)

// Clean fixtures: blank lines around headings and between blocks, no
// trailing line whitespace, LF separators. Each exercises a distinct
// packing path (prose packing, code fence atomicity, char-recursive
// oversize split, nested/sibling headings).
const offsetProseFixture = [
  "The kaleidoscope revealed an unexpectedly geographical pattern.",
  "",
  "Brainstorming sessions often produce a spontaneously transformative idea.",
  "",
  "Notwithstanding the labyrinthine instructions, the outcome was magnificent.",
  "",
  "A vulnerability disclosure requires careful, wholehearted reconciliation.",
].join("\n");

const offsetHeadingFixture = [
  "# Alpha",
  "",
  "Intro paragraph under alpha with several distinctive words.",
  "",
  "## Beta",
  "",
  "Body of beta section describing perpendicular concerns here.",
  "",
  "### Gamma",
  "",
  "Deeply nested gamma content with kaleidoscope imagery inside.",
  "",
  "## Delta",
  "",
  "Sibling of beta so gamma must not leak into the delta path.",
].join("\n");

const offsetFenceFixture = [
  "# Overview",
  "",
  "This document describes the encyclopedia of configuration options.",
  "",
  "```typescript",
  "function calculate(alpha: number, beta: number): number {",
  "  return alpha + beta;",
  "}",
  "```",
  "",
  "After the snippet, a perpendicular discussion of edge cases follows.",
  "",
  "Finally, a concluding paragraph about understandable design choices.",
].join("\n");

const offsetOversizeFixture = [
  "The quick brown fox jumps over the lazy dog.",
  "Does the marmot ever wonder why?",
  "Absolutely magnificent weather again today!",
  "Every sentence here fits within a single chunk.",
  "Punctuation must stay with its own sentence.",
  "Chunk boundaries land after terminal punctuation marks every time.",
].join(" ");

const offsetFixtures = [
  offsetProseFixture,
  offsetHeadingFixture,
  offsetFenceFixture,
  offsetOversizeFixture,
];

const offsetParamMatrix: Array<{ chunkSize: number; chunkOverlap: number }> = [
  { chunkSize: 60, chunkOverlap: 0 },
  { chunkSize: 80, chunkOverlap: 20 },
  { chunkSize: 150, chunkOverlap: 40 },
  { chunkSize: 250, chunkOverlap: 60 },
  { chunkSize: 400, chunkOverlap: 100 },
];

describe("TextChunker offsets + heading path (M6.3)", () => {
  for (const fixture of offsetFixtures) {
    for (const { chunkSize, chunkOverlap } of offsetParamMatrix) {
      test(`invariant holds: size=${chunkSize} overlap=${chunkOverlap} fixture="${fixture.slice(0, 16)}..."`, () => {
        const chunker = new TextChunker({ chunkSize, chunkOverlap });
        const result = chunker.chunkWithMeta(fixture);

        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;

        let prevEnd = 0;
        for (const meta of result.value) {
          // Exact non-overlap-body invariant.
          expect(fixture.slice(meta.startOffset, meta.endOffset)).toBe(
            meta.content.slice(meta.overlapChars),
          );
          // Well-formed offsets.
          expect(meta.overlapChars).toBeGreaterThanOrEqual(0);
          expect(meta.overlapChars).toBeLessThanOrEqual(meta.content.length);
          expect(meta.startOffset).toBeLessThanOrEqual(meta.endOffset);
          expect(meta.endOffset).toBeLessThanOrEqual(fixture.length);
          // Bodies advance monotonically through the source.
          expect(meta.startOffset).toBeGreaterThanOrEqual(
            prevEnd - meta.content.length,
          );
          expect(meta.endOffset).toBeGreaterThanOrEqual(prevEnd);
          prevEnd = meta.endOffset;
        }
      });
    }
  }

  test("chunkWithMeta content matches chunk() exactly", () => {
    const chunker = new TextChunker({ chunkSize: 150, chunkOverlap: 40 });
    const meta = chunker.chunkWithMeta(offsetHeadingFixture);
    const plain = chunker.chunk(offsetHeadingFixture);
    expect(isOk(meta) && isOk(plain)).toBe(true);
    if (!isOk(meta) || !isOk(plain)) return;
    expect(meta.value.map((m) => m.content)).toEqual(plain.value);
  });

  test("first chunk has zero overlap", () => {
    const chunker = new TextChunker({ chunkSize: 60, chunkOverlap: 20 });
    const result = chunker.chunkWithMeta(offsetProseFixture);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value[0]?.overlapChars).toBe(0);
    expect(result.value[0]?.startOffset).toBe(0);
  });

  test("headingPath tracks nested stack and resets on siblings", () => {
    // chunkSize 65 / overlap 0 keeps every block its own chunk so each
    // block's heading path is observable directly.
    const chunker = new TextChunker({ chunkSize: 65, chunkOverlap: 0 });
    const result = chunker.chunkWithMeta(offsetHeadingFixture);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;

    const pathOf = (needle: string) =>
      result.value.find((m) => m.content.startsWith(needle))?.headingPath;

    expect(pathOf("# Alpha")).toEqual(["Alpha"]);
    expect(pathOf("Intro paragraph")).toEqual(["Alpha"]);
    expect(pathOf("## Beta")).toEqual(["Alpha", "Beta"]);
    expect(pathOf("Body of beta")).toEqual(["Alpha", "Beta"]);
    expect(pathOf("### Gamma")).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(pathOf("Deeply nested gamma")).toEqual(["Alpha", "Beta", "Gamma"]);
    // Sibling of Beta pops Gamma and Beta.
    expect(pathOf("## Delta")).toEqual(["Alpha", "Delta"]);
    expect(pathOf("Sibling of beta")).toEqual(["Alpha", "Delta"]);
  });

  test("headingPath is empty for heading-free prose", () => {
    const chunker = new TextChunker({ chunkSize: 60, chunkOverlap: 0 });
    const result = chunker.chunkWithMeta(offsetProseFixture);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    for (const meta of result.value) expect(meta.headingPath).toEqual([]);
  });

  test("headings inside code fences are not treated as headings", () => {
    const chunker = new TextChunker({ chunkSize: 400, chunkOverlap: 0 });
    const result = chunker.chunkWithMeta(offsetFenceFixture);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    // The fence body contains no `#` heading; the only heading is
    // "Overview", so no chunk's path should include a code line.
    for (const meta of result.value) {
      for (const h of meta.headingPath) {
        expect(h).toBe("Overview");
      }
    }
  });

  test("classifies prose, code, and mixed chunks", () => {
    const chunker = new TextChunker({ chunkSize: 400, chunkOverlap: 0 });
    const prose = chunker.chunkWithMeta("Plain prose without a fenced block.");
    const code = chunker.chunkWithMeta("```ts\nconst answer = 42;\n```");
    const mixed = chunker.chunkWithMeta(
      "Prose before the example.\n\n```ts\nconst answer = 42;\n```",
    );

    expect(isOk(prose) && isOk(code) && isOk(mixed)).toBe(true);
    if (!isOk(prose) || !isOk(code) || !isOk(mixed)) return;
    expect(prose.value[0]?.kind).toBe("prose");
    expect(code.value[0]?.kind).toBe("code");
    expect(mixed.value[0]?.kind).toBe("mixed");
  });
});

// Deterministic paragraphs so offsets are reproducible across runs.
const makeCorpus = (size: number, separator: string): string => {
  let seed = 7;
  const nextWord = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return `word${seed % 1_000_000}`;
  };
  const paragraphs: string[] = [];
  let length = 0;
  while (length < size) {
    const paragraph = `${Array.from({ length: 40 }, nextWord).join(" ")}.`;
    paragraphs.push(paragraph);
    length += paragraph.length + separator.length;
  }
  return paragraphs.join(separator);
};

const squashWs = (value: string): string => value.replace(/\s+/g, " ").trim();

const bestOfMs = (runs: number, work: () => void): number =>
  Math.min(
    ...Array.from({ length: runs }, () => {
      const started = performance.now();
      work();
      return performance.now() - started;
    }),
  );

describe("TextChunker offset location on large inputs", () => {
  const chunker = new TextChunker({ chunkSize: 1000, chunkOverlap: 200 });

  test("clean text: every chunk is located verbatim", () => {
    const text = makeCorpus(200_000, "\n\n");
    const result = chunker.chunkWithMeta(text);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    for (const meta of result.value) {
      const fullStart = meta.endOffset - meta.content.length;
      expect(text.slice(fullStart, meta.endOffset)).toBe(meta.content);
      expect(meta.startOffset).toBe(fullStart + meta.overlapChars);
    }
  });

  test("messy separators: chunks align modulo whitespace, never zero-width", () => {
    const text = makeCorpus(200_000, " \n\n\n");
    const result = chunker.chunkWithMeta(text);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    let prevEnd = 0;
    for (const meta of result.value) {
      expect(meta.endOffset).toBeGreaterThan(meta.startOffset);
      expect(meta.endOffset).toBeGreaterThanOrEqual(prevEnd);
      expect(squashWs(text.slice(meta.startOffset, meta.endOffset))).toBe(
        squashWs(meta.content.slice(meta.overlapChars)),
      );
      prevEnd = meta.endOffset;
    }
  });

  test("messy separators: annotation time grows ~linearly", () => {
    const small = makeCorpus(250_000, " \n\n\n");
    const large = makeCorpus(1_000_000, " \n\n\n");
    const smallMs = bestOfMs(3, () => chunker.chunkWithMeta(small));
    const largeMs = bestOfMs(3, () => chunker.chunkWithMeta(large));
    // 4x input: linear ≈ 4x, the old unbounded scan was ≈ 16x.
    expect(largeMs).toBeLessThan(Math.max(smallMs, 2) * 10);
  });
});
