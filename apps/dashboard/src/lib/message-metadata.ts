import type { ArtifactReference } from "@renkonos/core";

/**
 * What RenkonOS keeps on a chat message beside its parts. It lives in
 * `metadata`, which goes over the wire and never reaches the model.
 */
type MessageLike = { metadata?: unknown };

const metadataOf = ({ metadata }: MessageLike): Record<string, unknown> =>
  typeof metadata === "object" && metadata !== null
    ? (metadata as Record<string, unknown>)
    : {};

const isArtifactReference = (value: unknown): value is ArtifactReference =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ArtifactReference).artifactId === "string" &&
  typeof (value as ArtifactReference).title === "string";

/**
 * The artifacts a user attached to a message. The server reads them to seed
 * the agent's context; a reload rebuilds them from the `references` column.
 */
export const readArtifactReferences = (
  message: MessageLike,
): ArtifactReference[] => {
  const { references } = metadataOf(message);
  return Array.isArray(references)
    ? references.filter(isArtifactReference)
    : [];
};

/**
 * Why a persisted turn failed. Without it, a failed turn with no text looks
 * like a live placeholder, and the conversation just seems to stop.
 */
export const readMessageError = (message: MessageLike): string | undefined => {
  const { error } = metadataOf(message);
  return typeof error === "string" ? error : undefined;
};
