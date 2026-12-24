import { type CitationTarget, replaceCitations } from "@renkonos/core/domain";

/**
 * Chat turns carry `[[cite:<artifactId>#<chunkIndex>]]` markers. Markdown has
 * no node for them, so they become ordinary links on a fragment href that the
 * chat's `a` renderer recognises and draws as a source chip.
 */
const CITE_HREF_PREFIX = "#cite:";
const CITE_HREF = /^#cite:([0-9a-f-]{36})\/(\d+)$/;

/** A marker still streaming in (`[[cite:8d46…`), hidden until it closes. */
const TRAILING_PARTIAL_MARKER = /\[\[cite:[^\]\n]*\]?$/;

const citationHref = ({ artifactId, chunkIndex }: CitationTarget): string =>
  `${CITE_HREF_PREFIX}${artifactId}/${chunkIndex}`;

/** The sources an answer cites, in the order of their chip numbers. */
export const citedArtifactIds = (text: string): string[] => {
  const ids = new Set<string>();
  replaceCitations(text, ({ artifactId }) => {
    ids.add(artifactId);
    return "";
  });
  return [...ids];
};

/** Markdown with every complete marker swapped for a numbered chip link. */
export const linkCitations = (text: string): string => {
  const order: string[] = [];
  const ordinalOf = (artifactId: string): number => {
    if (!order.includes(artifactId)) order.push(artifactId);
    return order.indexOf(artifactId) + 1;
  };
  return replaceCitations(
    text.replace(TRAILING_PARTIAL_MARKER, ""),
    (ref) => `[${ordinalOf(ref.artifactId)}](${citationHref(ref)})`,
  );
};

/** The target of a chip link, or `undefined` for any other href. */
export const parseCitationHref = (
  href: string | undefined,
): CitationTarget | undefined => {
  const m = href?.match(CITE_HREF);
  return m?.[1] && m[2]
    ? { artifactId: m[1], chunkIndex: Number(m[2]) }
    : undefined;
};
