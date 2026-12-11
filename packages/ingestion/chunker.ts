import { err, ok, type Result } from "@onrails/result";

export interface ChunkerOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

export type ChunkKind = "prose" | "code" | "mixed";

/**
 * A chunk plus its provenance into the source text. Offsets index the
 * text as fed to the chunker (ingestion feeds `artifact.content`
 * verbatim) and describe the NON-OVERLAP body: the overlap prefix
 * carried from the previous chunk has length `overlapChars`, so the
 * exact invariant is
 *
 *   source.slice(startOffset, endOffset) === content.slice(overlapChars)
 *
 * `headingPath` is the stack of enclosing markdown headings at the
 * body's start (empty when none). Substrate for observation
 * claim-span verification (ADR-0006 #122).
 */
export interface ChunkMeta {
  content: string;
  kind: ChunkKind;
  headingPath: string[];
  startOffset: number;
  endOffset: number;
  overlapChars: number;
}

type BlockKind = Exclude<ChunkKind, "mixed">;
type Block = { kind: BlockKind; text: string };

const FENCE_PREFIX = "```";
const PROSE_OVERFLOW_SEPARATORS = ["\n", ". ", "! ", "? ", " ", ""] as const;

/**
 * Markdown-aware recursive chunker. Splits content into blocks first
 * (paragraphs and atomic code fences), greedy-packs them into chunks
 * within `chunkSize`, and falls back to character-level recursive
 * splitting when a single prose block exceeds the budget.
 *
 * Why block-aware: web ingestion produces Markdown via Readability +
 * Turndown. A char-based recursive split would happily slice a code
 * fence in half ("```typesc / ript\nfn() {..." across two chunks) and
 * break identifiers mid-token. Both wreck downstream search and graph
 * extraction quality.
 *
 * What's preserved as-is:
 *   - Code fences: never split mid-fence. A fence larger than
 *     `chunkSize` becomes its own oversize chunk (acceptable; better
 *     than a torn block).
 *   - Heading lines (lines starting with `#`) start a new block even
 *     without a preceding blank line — handles poorly-formatted input
 *     without forcing the producer to be perfect.
 */
export class TextChunker {
  readonly #chunkSize: number;
  readonly #chunkOverlap: number;

  /**
   * Result-returning factory. Prefer this over `new TextChunker(...)` when
   * options can come from untrusted input (per-call overrides, parsed
   * settings); the validation error is captured as a Result instead of
   * thrown.
   */
  static create(options: ChunkerOptions = {}): Result<TextChunker, Error> {
    const chunkSize = options.chunkSize ?? 1000;
    const chunkOverlap = options.chunkOverlap ?? 200;
    return chunkOverlap >= chunkSize
      ? err(new Error("chunkOverlap must be smaller than chunkSize"))
      : ok(new TextChunker(options));
  }

  /**
   * Constructs a chunker. Treats invalid options as input-validation
   * errors at the factory boundary — call `TextChunker.create(opts)` to
   * get a `Result`. The constructor itself never throws; if you bypass
   * the factory with `chunkOverlap >= chunkSize`, the overlap is
   * clamped to `chunkSize - 1` (or 0) so chunking remains well-defined.
   */
  constructor(options: ChunkerOptions = {}) {
    this.#chunkSize = options.chunkSize ?? 1000;
    const overlap = options.chunkOverlap ?? 200;
    this.#chunkOverlap =
      overlap >= this.#chunkSize ? Math.max(0, this.#chunkSize - 1) : overlap;
  }

  /**
   * Splits text into chunks.
   */
  chunk(text: string): Result<string[], Error> {
    return !text || text.trim() === "" ? ok([]) : ok(this.#splitMarkdown(text));
  }

  /**
   * Same chunking as `chunk`, plus per-chunk provenance (source
   * offsets + enclosing heading path). Content is produced by the
   * exact same path as `chunk` — offsets are recovered by a separate
   * alignment pass, so M6.1/M6.2 packing semantics are untouched.
   *
   * Offsets are exact for clean markdown (blocks separated by `\n\n`,
   * no edge whitespace — what Turndown emits). Under abnormal
   * whitespace the chunker normalizes separators, so the body is not a
   * verbatim substring; alignment then degrades to a whitespace-tolerant
   * span (still monotone, real source) rather than the strict invariant.
   */
  chunkWithMeta(text: string): Result<ChunkMeta[], Error> {
    if (!text || text.trim() === "") return ok([]);
    const chunks = this.#splitMarkdown(text);
    return ok(annotateChunks(text, chunks));
  }

  #splitMarkdown(text: string): string[] {
    const blocks = parseBlocks(text);
    const chunks: string[] = [];
    let current = "";

    const flush = () => {
      const trimmed = current.trimEnd();
      if (trimmed) chunks.push(trimmed);
      current = "";
    };

    for (const block of blocks) {
      const blockText = block.text;
      const separatorLength = current ? 2 : 0;

      if (
        current.length + separatorLength + blockText.length <=
        this.#chunkSize
      ) {
        current = current ? `${current}\n\n${blockText}` : blockText;
        continue;
      }

      // Block won't fit alongside the current accumulator.
      if (current) flush();

      if (blockText.length <= this.#chunkSize) {
        // Block fits on its own; start a new accumulator with overlap
        // pulled from the just-flushed chunk.
        current = this.#startNewChunk(chunks, blockText);
        continue;
      }

      // Block alone exceeds chunkSize. For code, we keep the fence
      // intact even at the cost of an oversize chunk — a torn fence is
      // worse than an oversized one. For prose, fall through to char-
      // recursive split using the prose-overflow separators.
      if (block.kind === "code") {
        chunks.push(blockText);
        continue;
      }

      const subChunks = this.#splitOversizedProse(blockText);
      // All but the last sub-chunk land directly; the tail seeds the
      // next iteration so the next block can pack alongside it.
      for (const sub of subChunks.slice(0, -1)) chunks.push(sub);
      const tail = subChunks[subChunks.length - 1];
      current = tail ?? "";
    }

    flush();
    return chunks;
  }

  #startNewChunk(prevChunks: string[], blockText: string): string {
    const last = prevChunks[prevChunks.length - 1] ?? "";
    const overlap = this.#tailOverlap(last);
    return overlap ? `${overlap}\n\n${blockText}` : blockText;
  }

  // Tail of the previous chunk, snapped so it never tears a code fence or
  // a word. Snapping only moves the start forward — overlap can shrink,
  // never exceed #chunkOverlap.
  #tailOverlap(last: string): string {
    if (this.#chunkOverlap <= 0 || !last) return "";
    let start = Math.max(0, last.length - this.#chunkOverlap);
    start = snapPastFence(last, start);
    start = snapToWordStart(last, start);
    return last.slice(start);
  }

  /**
   * Recursive character splitter used only as a fallback when a single
   * prose block exceeds `chunkSize`. Walks the separator ladder
   * (paragraph → line → space → character) until something fits.
   */
  #splitOversizedProse(text: string): string[] {
    return this.#splitText(text, PROSE_OVERFLOW_SEPARATORS);
  }

  #splitText(text: string, separators: readonly string[]): string[] {
    const separator =
      separators.find((s) => s === "" || text.includes(s)) ??
      separators[separators.length - 1] ??
      "";

    const separatorIndex = separators.indexOf(separator);
    const nextSeparators =
      separatorIndex !== -1 ? separators.slice(separatorIndex + 1) : [];

    const splits = text.split(separator);
    const finalChunks: string[] = [];
    let currentChunk = "";
    const isSentenceBoundary = [". ", "! ", "? "].includes(separator);

    for (let i = 0; i < splits.length; i++) {
      const split = splits[i];
      if (split === undefined) continue;

      // Sentence boundaries stay with left chunk; others use original prepend logic
      const part = isSentenceBoundary
        ? i < splits.length - 1
          ? split + separator
          : split
        : i === 0
          ? split
          : separator + split;

      if (currentChunk.length + part.length <= this.#chunkSize) {
        currentChunk += part;
      } else {
        if (currentChunk !== "") {
          finalChunks.push(currentChunk);
        }

        const overlap = currentChunk.slice(-this.#chunkOverlap);

        if (part.length > this.#chunkSize) {
          const subChunks = this.#splitText(part, nextSeparators);
          if (subChunks.length > 0) {
            const [firstSub] = subChunks;
            if (firstSub !== undefined) {
              currentChunk = overlap + firstSub;
              if (currentChunk.length > this.#chunkSize) {
                if (overlap !== "") finalChunks.push(overlap);
                finalChunks.push(...subChunks);
                currentChunk = "";
              } else {
                for (
                  let subIndex = 1;
                  subIndex < subChunks.length;
                  subIndex++
                ) {
                  const subChunk = subChunks[subIndex];
                  if (subChunk !== undefined) finalChunks.push(subChunk);
                }
              }
            }
          } else {
            currentChunk = overlap;
          }
        } else {
          currentChunk = overlap + part;
        }
      }
    }

    if (currentChunk !== "" && currentChunk.trim() !== "") {
      finalChunks.push(currentChunk);
    }

    return finalChunks;
  }
}

const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && /\w/.test(ch);

// If `start` lands inside a fence block, jump to just after its close —
// otherwise the overlap carries an unmatched ``` into the next chunk.
function snapPastFence(text: string, start: number): number {
  let snapped = start;
  for (const { start: fenceStart, end: fenceEnd } of fenceRanges(text)) {
    if (snapped > fenceStart && snapped < fenceEnd) snapped = fenceEnd;
  }
  return snapped;
}

// Advance past a torn word so the overlap never begins mid-token.
function snapToWordStart(text: string, start: number): number {
  let i = start;
  while (i < text.length && isWordChar(text[i - 1]) && isWordChar(text[i])) i++;
  return i;
}

/**
 * Char ranges `[start, end)` of each fence block in `text` (opening ```
 * line through the closing ``` line, inclusive of its trailing newline).
 * An unclosed trailing fence extends to the end of `text`.
 */
function fenceRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const lines = text.split("\n");
  let pos = 0;
  let fenceStart = -1;

  for (const line of lines) {
    if (line.trimStart().startsWith(FENCE_PREFIX)) {
      if (fenceStart === -1) {
        fenceStart = pos;
      } else {
        ranges.push({
          start: fenceStart,
          end: Math.min(pos + line.length + 1, text.length),
        });
        fenceStart = -1;
      }
    }
    pos += line.length + 1;
  }
  if (fenceStart !== -1) ranges.push({ start: fenceStart, end: text.length });

  return ranges;
}

function classifyChunkKind(content: string): ChunkKind {
  if (!content.includes(FENCE_PREFIX)) return "prose";
  const ranges = fenceRanges(content);
  if (ranges.length === 0) return "prose";

  let cursor = 0;
  for (const range of ranges) {
    if (content.slice(cursor, range.start).trim()) return "mixed";
    cursor = range.end;
  }

  return content.slice(cursor).trim() ? "mixed" : "code";
}

/**
 * Walks lines and partitions content into prose paragraphs and atomic
 * code fences. A code fence is everything from a line starting with
 * ``` through the matching closing line (inclusive).
 *
 * Heading lines (those starting with `#`) start a new prose block
 * regardless of preceding blank-line, so a markdown doc that doesn't
 * separate sections with double newlines still chunks reasonably.
 *
 * Blank lines separate prose blocks. Indented (4-space) code blocks
 * are not detected — Turndown emits fenced code by default in our
 * pipeline, so the omission is intentional.
 */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split("\n");
  let proseBuffer: string[] = [];
  let inFence = false;
  let fenceBuffer: string[] = [];

  const flushProse = () => {
    const joined = proseBuffer.join("\n").trim();
    if (joined) blocks.push({ kind: "prose", text: joined });
    proseBuffer = [];
  };

  const flushFence = () => {
    if (fenceBuffer.length) {
      blocks.push({ kind: "code", text: fenceBuffer.join("\n") });
    }
    fenceBuffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trimStart();

    if (trimmed.startsWith(FENCE_PREFIX)) {
      if (!inFence) {
        flushProse();
        fenceBuffer = [line];
        inFence = true;
      } else {
        fenceBuffer.push(line);
        flushFence();
        inFence = false;
      }
      continue;
    }

    if (inFence) {
      fenceBuffer.push(line);
      continue;
    }

    if (line.trim() === "") {
      flushProse();
      continue;
    }

    // Headings start a new prose block even without a preceding blank.
    if (trimmed.startsWith("#") && proseBuffer.length > 0) {
      flushProse();
    }

    proseBuffer.push(line);
  }

  // Unclosed fence: better to keep the partial fence as code (preserves
  // the boundary) than to reinterpret as prose.
  if (inFence) flushFence();
  flushProse();

  return blocks;
}

interface HeadingMark {
  pos: number;
  level: number;
  text: string;
  path: string[];
}

const ATX_HEADING = /^(#{1,6})\s+(.*)$/;

// ATX headings and their source offsets, skipping fenced regions (a
// `# comment` inside a code fence is not a heading).
function extractHeadings(text: string): HeadingMark[] {
  if (!text.includes("#")) return [];

  const marks: HeadingMark[] = [];
  let stack: HeadingMark[] = [];
  let pos = 0;
  let inFence = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith(FENCE_PREFIX)) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = ATX_HEADING.exec(trimmed);
      if (m?.[1] && m[2] !== undefined) {
        const level = m[1].length;
        const text = m[2].trim();
        while (
          stack.at(-1)?.level !== undefined &&
          (stack.at(-1)?.level ?? 0) >= level
        ) {
          stack = stack.slice(0, -1);
        }
        const mark: HeadingMark = {
          pos,
          level,
          text,
          path: [...stack.map((heading) => heading.text), text],
        };
        stack.push(mark);
        marks.push(mark);
      }
    }
    pos += line.length + 1;
  }
  return marks;
}

// Heading stack in effect at `offset`: each heading drops siblings and
// deeper levels, so `## D` after `### C` under `# A` yields [A, D].
function headingPathAt(offset: number, marks: HeadingMark[]): string[] {
  let low = 0;
  let high = marks.length - 1;
  let match = -1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const mark = marks[middle];
    if (mark === undefined) break;
    if (mark.pos <= offset) {
      match = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return marks[match]?.path.slice() ?? [];
}

const isWs = (ch: string | undefined): boolean =>
  ch !== undefined && /\s/.test(ch);

// Maps each content boundary [0..content.length] to a source position,
// starting the match at `start`. A whitespace run in content matches a
// (non-empty) whitespace run in source; every other char must match
// verbatim. Clean input yields a contiguous 1:1 mapping (exact
// invariant); abnormal whitespace still yields a monotone span.
interface MatchResult {
  endOffset: number;
  overlapStartOffset: number;
  overlapChars: number;
}

interface LocatedChunk extends MatchResult {
  fullStart: number;
}

function matchAt(
  text: string,
  content: string,
  start: number,
  previousEnd: number,
): MatchResult | null {
  let j = start;
  let i = 0;
  let overlapStartOffset: number | undefined;
  let overlapChars = 0;
  while (i < content.length) {
    if (isWs(content[i])) {
      if (!isWs(text[j])) return null;
      let i2 = i;
      while (i2 < content.length && isWs(content[i2])) {
        i2++;
      }
      if (j < previousEnd) {
        overlapChars += i2 - i;
      } else if (overlapStartOffset === undefined) {
        overlapStartOffset = j;
      }
      while (j < text.length && isWs(text[j])) j++;
      i = i2;
    } else {
      if (text[j] !== content[i]) return null;
      if (j < previousEnd) {
        overlapChars++;
      } else if (overlapStartOffset === undefined) {
        overlapStartOffset = j;
      }
      j++;
      i++;
    }
  }
  return {
    endOffset: j,
    overlapStartOffset: overlapStartOffset ?? j,
    overlapChars,
  };
}

// Extra start positions scanned past the expected frontier, absorbing
// separators the splitter dropped between chunks.
const LOCATE_SLACK = 1024;

// First non-whitespace position at or after `from` (text.length if none).
const nextNonWs = (text: string, from: number): number => {
  const pattern = /\S/g;
  pattern.lastIndex = from;
  return pattern.exec(text)?.index ?? text.length;
};

// Chunks are emitted in source order, so the next one starts inside the
// previous chunk's span (overlap) or just past it. Starts are searched
// only up to the first non-whitespace char after the frontier plus twice
// the chunk length — bounding each lookup keeps annotation linear when a
// chunk isn't a verbatim substring (an unbounded indexOf/scan to EOF per
// chunk was quadratic on PDF-style " \n\n\n" separators).
const locateLimit = (
  text: string,
  content: string,
  from: number,
  previousEnd: number,
): number =>
  Math.min(
    text.length,
    nextNonWs(text, Math.max(from, previousEnd)) +
      2 * content.length +
      LOCATE_SLACK,
  );

// First alignment of `content` starting in [from, locateLimit]; quick-
// filtered on the first non-whitespace char (exact for clean input,
// where content whitespace maps 1:1 to source) to keep the scan cheap.
function locate(
  text: string,
  content: string,
  from: number,
  previousEnd: number,
): LocatedChunk | null {
  const start = Math.max(0, from);
  const limit = locateLimit(text, content, start, previousEnd);
  const windowed = text.slice(start, limit + content.length).indexOf(content);
  const exactStart = windowed === -1 ? -1 : start + windowed;
  if (exactStart !== -1) {
    return {
      fullStart: exactStart,
      endOffset: exactStart + content.length,
      overlapStartOffset:
        exactStart +
        Math.min(content.length, Math.max(0, previousEnd - exactStart)),
      overlapChars: Math.min(
        content.length,
        Math.max(0, previousEnd - exactStart),
      ),
    };
  }

  const anchor = content.search(/\S/);
  const lead = anchor === -1 ? 0 : anchor;
  const first = content[lead];
  for (let at = start; at <= limit; at++) {
    if (first !== undefined && text[at + lead] !== first) continue;
    const match = matchAt(text, content, at, previousEnd);
    if (match) return { fullStart: at, ...match };
  }
  return null;
}

// Recovers per-chunk offsets by aligning each chunk (in order) to the
// source. overlapChars = the leading chars whose source position falls
// within the previous chunk's covered region; the body is what remains.
function annotateChunks(text: string, chunks: string[]): ChunkMeta[] {
  const marks = extractHeadings(text);
  const hasFences = text.includes(FENCE_PREFIX);
  const metas: ChunkMeta[] = [];
  let searchFrom = 0;
  let prevEnd = 0;
  for (const content of chunks) {
    const located = locate(text, content, searchFrom, prevEnd);
    if (!located) {
      // Non-verbatim (normalized separators): emit a zero-width span at
      // the frontier rather than a fabricated offset.
      metas.push({
        content,
        kind: hasFences ? classifyChunkKind(content) : "prose",
        headingPath: headingPathAt(prevEnd, marks),
        startOffset: prevEnd,
        endOffset: prevEnd,
        overlapChars: content.length,
      });
      continue;
    }
    const { fullStart, endOffset, overlapStartOffset, overlapChars } = located;
    const startOffset = overlapStartOffset;
    metas.push({
      content,
      kind: hasFences ? classifyChunkKind(content) : "prose",
      headingPath: headingPathAt(startOffset, marks),
      startOffset,
      endOffset,
      overlapChars,
    });
    searchFrom = fullStart + 1;
    prevEnd = Math.max(prevEnd, endOffset);
  }
  return metas;
}
