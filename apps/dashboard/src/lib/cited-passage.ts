/**
 * A citation names a stored chunk of raw source text, but the page shows that
 * text rendered. The two share their letters and digits, so the passage is
 * matched on those alone.
 */

const PASSAGE_HASH = /^passage-(\d+)$/;

/** The hash, not a search param: links to other sources keep the search. */
export const passageHash = (chunkIndex: number): string =>
  `passage-${chunkIndex}`;

export const parsePassageHash = (hash: string): number | undefined => {
  const index = hash.match(PASSAGE_HASH)?.[1];
  return index === undefined ? undefined : Number(index);
};

/** UTF-16 offsets, end exclusive. */
export type TextSpan = { start: number; end: number };

type Squeezed = { text: string; offsets: number[] };

const squeeze = (text: string): Squeezed => {
  const runs: string[] = [];
  const offsets: number[] = [];
  for (const run of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    runs.push(run[0]);
    for (let i = 0; i < run[0].length; i++) offsets.push(run.index + i);
  }
  return { text: runs.join(""), offsets };
};

/**
 * Markdown whose letters are not on the page: images, link targets, markers.
 * A chunk can begin or end inside a link target.
 */
const UNSHOWN_MARKUP =
  /(?<![\s\S])[^\s([]*\)|!\[[^\]]*\]\([^)]*\)|(?<=\])\([^)]*(?:\)|(?![\s\S]))|^\s*```\S*|^\s*\d+[.)](?=\s)|^\s*(?:[-*+]\s+)?\[[ xX]\](?=\s)/gm;

/** Long enough to be rare in a document, short enough to miss odd markup. */
const EDGE = 40;

const findEdges = (shown: string, passage: string): TextSpan | undefined => {
  const start = shown.indexOf(passage.slice(0, EDGE));
  if (start === -1) return undefined;
  const headEnd = start + Math.min(EDGE, passage.length);
  const tail = shown.indexOf(passage.slice(-EDGE), start);
  const isNear = tail !== -1 && tail - start <= passage.length * 2;
  return {
    start,
    end: isNear ? tail + Math.min(EDGE, passage.length) : headEnd,
  };
};

/** Where `passage` stands in the text on the page, or undefined. */
export const findPassage = (
  shown: string,
  passage: string,
): TextSpan | undefined => {
  const page = squeeze(shown);
  const raw = squeeze(passage).text;
  const rendered = squeeze(passage.replace(UNSHOWN_MARKUP, " ")).text;
  if (!rendered) return undefined;

  const whole = [raw, rendered]
    .map((text) => ({ start: page.text.indexOf(text), length: text.length }))
    .find(({ start }) => start !== -1);
  const match = whole
    ? { start: whole.start, end: whole.start + whole.length }
    : findEdges(page.text, rendered);
  const start = match && page.offsets[match.start];
  const last = match && page.offsets[match.end - 1];
  return start === undefined || last === undefined
    ? undefined
    : { start, end: last + 1 };
};
