/**
 * The chat agent's citation convention: `[[cite:<artifactId>#<chunkIndex>]]`
 * written inline, right after the sentence a retrieved passage supports.
 *
 * A marker is machine-parseable on purpose — prose like "according to
 * artifact abc-123" cannot be checked against what the turn actually
 * retrieved, so it renders as a claim rather than a citation. Everything
 * downstream (the turn verifier, the UI's citation chips) works off
 * `parseCitations`, so this module is the single definition of the syntax.
 */

/** What a citation points at: one chunk of one artifact. */
export type CitationTarget = {
  artifactId: string;
  chunkIndex: number;
};

/** One parsed marker, with the exact source text it was written as. */
export type CitationRef = CitationTarget & {
  /** The literal `[[cite:…]]` text, for replacement in place. */
  raw: string;
};

/**
 * Fresh regex per call: a shared global regex carries `lastIndex` between
 * calls and would silently skip markers on every other pass.
 */
const citationPattern = (): RegExp =>
  /\[\[cite:\s*([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*#\s*(\d+)\s*\]\]/g;

/** Render a reference in the canonical marker syntax. */
export const formatCitation = (ref: CitationTarget): string =>
  `[[cite:${ref.artifactId}#${ref.chunkIndex}]]`;

/** Every marker in `text`, in the order written. Duplicates are kept. */
export const parseCitations = (text: string): CitationRef[] =>
  [...text.matchAll(citationPattern())].map((m) => ({
    artifactId: (m[1] ?? "").toLowerCase(),
    chunkIndex: Number(m[2]),
    raw: m[0],
  }));

/** `text` with every marker removed — the prose a reader would hear. */
export const stripCitations = (text: string): string =>
  text.replace(citationPattern(), "").replace(/ +([.,;:!?])/g, "$1");

/** Replace each marker with whatever `render` returns for it. */
export const replaceCitations = (
  text: string,
  render: (ref: CitationRef) => string,
): string =>
  text.replace(
    citationPattern(),
    (raw, artifactId: string, chunkIndex: string) =>
      render({
        artifactId: artifactId.toLowerCase(),
        chunkIndex: Number(chunkIndex),
        raw,
      }),
  );
