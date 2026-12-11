import {
  type CitationRef,
  type CitationTarget,
  parseCitations,
  replaceCitations,
} from "./citation";

/**
 * Verification for the agent's `[[cite:…]]` markers: a citation counts only
 * if the turn's own tool results actually surfaced that artifact/chunk pair.
 *
 * A marker the model invented is worse than no marker — it reads as evidence
 * and points nowhere — so the turn drops unverified ones before persisting
 * the answer, and says how many it dropped.
 */

/** Set-membership key for one cited chunk. */
export const citationKey = (target: CitationTarget): string =>
  `${target.artifactId.toLowerCase()}#${target.chunkIndex}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const readArtifactId = (node: Record<string, unknown>): string | undefined =>
  typeof node.artifactId === "string" ? node.artifactId : undefined;

/**
 * Chunk position under two names: search hits carry `chunkIndex`, while
 * `artifact_get_chunks` returns `index` on rows that also carry `content`
 * (narrow enough not to catch unrelated `index` fields).
 */
const readChunkIndex = (node: Record<string, unknown>): number | undefined => {
  if (typeof node.chunkIndex === "number") return node.chunkIndex;
  const isChunkRow = typeof node.content === "string";
  return isChunkRow && typeof node.index === "number" ? node.index : undefined;
};

/**
 * Walks a tool call's input and output for artifact/chunk pairs the model is
 * entitled to cite. The walk is structural rather than per-tool so a new
 * retrieval tool is citable the day it ships, as long as it names its fields
 * the way the existing ones do.
 *
 * `artifactId` is inherited from enclosing scope — `artifact_get_chunks`
 * names the artifact once, in its input, and returns bare chunk rows.
 */
const walk = (
  node: unknown,
  inheritedArtifactId: string | undefined,
  found: Set<string>,
): void => {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, inheritedArtifactId, found);
    return;
  }
  if (!isRecord(node)) return;

  const artifactId = readArtifactId(node) ?? inheritedArtifactId;
  const chunkIndex = readChunkIndex(node);
  if (artifactId && chunkIndex !== undefined) {
    found.add(citationKey({ artifactId, chunkIndex }));
  }
  for (const value of Object.values(node)) walk(value, artifactId, found);
};

/** Every artifact/chunk pair one tool call put in front of the model. */
export const collectCitationTargets = (
  input: unknown,
  output: unknown,
): Set<string> => {
  const found = new Set<string>();
  const seed = isRecord(input) ? readArtifactId(input) : undefined;
  walk(input, undefined, found);
  walk(output, seed, found);
  return found;
};

/** The verified answer, plus what each marker was ruled to be. */
export type CitationVerdict = {
  /** `text` with unverifiable markers removed. */
  text: string;
  kept: CitationRef[];
  dropped: CitationRef[];
};

/**
 * Drops markers that no tool result in this turn supports. Kept markers pass
 * through verbatim, so rendering stays the parser's job.
 */
export const verifyCitations = (
  text: string,
  allowed: ReadonlySet<string>,
): CitationVerdict => {
  const refs = parseCitations(text);
  const isAllowed = (ref: CitationRef) => allowed.has(citationKey(ref));
  const verified = replaceCitations(text, (ref) =>
    isAllowed(ref) ? ref.raw : "",
  ).replace(/ +([.,;:!?])/g, "$1");
  return {
    text: verified,
    kept: refs.filter(isAllowed),
    dropped: refs.filter((ref) => !isAllowed(ref)),
  };
};
