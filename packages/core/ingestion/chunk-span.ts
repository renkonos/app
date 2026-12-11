import { z } from "zod";

/**
 * A chunk's provenance into its artifact's content, as persisted on
 * `chunks.metadata` by the ingestion service. Offsets index the text fed to
 * the chunker (`artifact.content`, verbatim) and describe the NON-OVERLAP
 * body: the overlap prefix carried from the previous chunk has length
 * `overlapChars`, so the exact invariant is
 *
 *   content.slice(startOffset, endOffset) === chunk.content.slice(overlapChars)
 *
 * Citation UI highlights `[startOffset, endOffset)` — the span the chunk
 * actually contributes, without re-highlighting the previous chunk's tail.
 */
export const ChunkSpanSchema = z.object({
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().nonnegative(),
  overlapChars: z.number().int().nonnegative(),
});

export type ChunkSpan = z.infer<typeof ChunkSpanSchema>;

/**
 * Read the span off persisted chunk metadata. Returns null for chunks
 * written before spans were recorded, or by a path that did not set them —
 * callers degrade to chunk-index navigation rather than a wrong highlight.
 */
export const readChunkSpan = (
  metadata: Record<string, unknown> | undefined,
): ChunkSpan | null => {
  const parsed = ChunkSpanSchema.safeParse(metadata);
  return parsed.success ? parsed.data : null;
};
