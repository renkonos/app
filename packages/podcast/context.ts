import type { SearchResult, SearchService } from "@renkonos/search";

/**
 * Context primitives shared by the two ways an episode gets its source
 * material — the standalone search path (`generate-episode.ts`) and the
 * conversation path (`conversation-context.ts`). They live here rather than
 * in either one so the conversation path can reuse the budget rule without
 * importing the module that imports it.
 */

export const CONTEXT_CHAR_BUDGET = 8000;

/** Hits pulled per standalone-search episode. */
export const SEARCH_LIMIT = 20;

/** Just the slice of `SearchService` this package calls — a `Pick` (not the
 * concrete class) so a test double can satisfy it without instantiating the
 * real thing's private-field repos/settings. */
export type SearchPort = Pick<SearchService, "search">;

/**
 * Joins pre-ordered sections with blank lines, dropping later sections once
 * the char budget is exceeded rather than truncating mid-section. The first
 * section is always kept even if it alone busts the budget — callers order
 * by importance, so the most important material never silently disappears.
 */
export function packSections(
  sections: string[],
  charBudget: number = CONTEXT_CHAR_BUDGET,
): string {
  const kept: string[] = [];
  let used = 0;
  for (const section of sections) {
    const size = section.length + (kept.length > 0 ? 2 : 0); // "\n\n" separator
    if (kept.length > 0 && used + size > charBudget) continue;
    kept.push(section);
    used += size;
  }
  return kept.join("\n\n");
}

/** One retrieved chunk as a labelled section, `## title (artifactId)`. */
export const sourceSection = (
  title: string,
  artifactId: string,
  content: string,
): string => `## ${title} (${artifactId})\n${content}`;

/**
 * Concatenates retrieved chunk texts into one context blob, highest
 * `hybridScore` first, dropping the lowest-scoring hits once the char
 * budget is exceeded — so the budget never silently discards the best hit.
 */
export function buildContext(
  results: SearchResult[],
  charBudget: number = CONTEXT_CHAR_BUDGET,
): string {
  const sections = [...results]
    .sort((a, b) => b.hybridScore - a.hybridScore)
    .map((r) =>
      sourceSection(r.artifact.title, r.artifact.id, r.chunk.content),
    );
  return packSections(sections, charBudget);
}
