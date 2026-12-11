import type { ArtifactReference } from "@renkonos/core";
import type { UIMessage } from "ai";

/**
 * Custom UIMessage data-part type carrying an artifact a user attached to a
 * message. Lives on the wire (client → server), is read server-side to seed
 * the agent's context, and is reconstructed from the persisted `references`
 * column when a conversation reloads so chips re-render.
 */
export const ARTIFACT_REFERENCE_PART = "data-artifactReference" as const;

export type ArtifactReferencePart = {
  type: typeof ARTIFACT_REFERENCE_PART;
  data: ArtifactReference;
};

export const artifactReferencePart = (
  ref: ArtifactReference,
): ArtifactReferencePart => ({ type: ARTIFACT_REFERENCE_PART, data: ref });

const isArtifactReference = (value: unknown): value is ArtifactReference =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ArtifactReference).artifactId === "string" &&
  typeof (value as ArtifactReference).title === "string";

type TypedPart = { type: string };

/** True when a message part is an artifact reference (for render matching). */
export const isArtifactReferencePart = (
  part: TypedPart,
): part is ArtifactReferencePart =>
  part.type === ARTIFACT_REFERENCE_PART &&
  isArtifactReference((part as ArtifactReferencePart).data);

/** Pull every artifact reference attached to a single UIMessage. */
export function readArtifactReferences(
  message: UIMessage,
): ArtifactReference[] {
  const refs: ArtifactReference[] = [];
  for (const part of message.parts) {
    if (part.type !== ARTIFACT_REFERENCE_PART) continue;
    const data = (part as ArtifactReferencePart).data;
    if (isArtifactReference(data)) refs.push(data);
  }
  return refs;
}

/** Strip reference parts — used before handing messages to the model, which
 * gets the references as a system note instead of raw UI parts. */
export const stripArtifactReferenceParts = (message: UIMessage): UIMessage =>
  !message.parts.some((p) => p.type === ARTIFACT_REFERENCE_PART)
    ? message
    : {
        ...message,
        parts: message.parts.filter((p) => p.type !== ARTIFACT_REFERENCE_PART),
      };
