import type { ArtifactReference } from "@renkonos/core";
import type { MentionData } from "./mention-search";

/**
 * How one `@` chip contributes to the outgoing turn.
 *
 * A mention renders into the prose as the thing it names, so the message reads
 * naturally on reload ("summarize Learn You a Haskell", not "summarize @"). An
 * artifact additionally contributes a reference part, deduped; an entity is
 * text only, keeping its `@` so the model knows to resolve it through the
 * graph.
 *
 * Appends to `references` in place — the caller accumulates across the walk.
 *
 * Kept free of any `lexical` import so it stays unit-testable: pulling in
 * `lexical-beautiful-mentions` under bun trips a temporal-dead-zone error in
 * @lexical/react's circular imports.
 */
export const renderMention = (
  data: MentionData,
  title: string,
  references: ArtifactReference[],
): string => {
  if (data.kind !== "artifact") return `@${title}`;
  if (!references.some((r) => r.artifactId === data.id)) {
    references.push({ artifactId: data.id, title });
  }
  return title;
};
