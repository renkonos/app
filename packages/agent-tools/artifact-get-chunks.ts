import { readChunkSpan } from "@renkonos/core";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactGetChunksDescription =
  "Read a contiguous range of an artifact's chunks by index (inclusive). " +
  "Use to continue reading from a search hit — e.g. the next chunk of a " +
  "table that artifact_search returned chunk N of — without re-searching. " +
  "chunkCount reports the artifact's total so you know the valid range.";

export const artifactGetChunksInput = z.object({
  artifactId: z.string().describe("The id of the artifact to read"),
  fromChunk: z
    .number()
    .int()
    .nonnegative()
    .describe("First chunk index to return (0-based, inclusive)"),
  toChunk: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Last chunk index to return (inclusive; default fromChunk)"),
});

export type ArtifactGetChunksInput = z.infer<typeof artifactGetChunksInput>;

export const artifactGetChunksOutput = z.object({
  /** False when no artifact with the id exists in the workspace. */
  found: z.boolean(),
  /** Total chunks in the artifact, so callers can page sensibly. */
  chunkCount: z.number().int().nonnegative(),
  chunks: z.array(
    z.object({
      id: z.uuid(),
      index: z.number().int().nonnegative(),
      content: z.string(),
      /**
       * Character span this chunk occupies in the artifact's content, so a
       * citation can point at the passage rather than the whole document.
       * Null for chunks ingested before spans were recorded.
       */
      span: z
        .object({
          startOffset: z.number().int().nonnegative(),
          endOffset: z.number().int().nonnegative(),
        })
        .nullable(),
    }),
  ),
});

export type ArtifactGetChunksOutput = z.infer<typeof artifactGetChunksOutput>;

/** Caps one call's payload; ranges wider than this are clamped. */
const MAX_CHUNKS_PER_CALL = 20;

export const executeArtifactGetChunks = (
  args: ArtifactGetChunksInput,
  services: AgentToolServices,
  ctx: ToolCtx,
) => {
  const from = args.fromChunk;
  const to = Math.min(
    args.toChunk ?? args.fromChunk,
    from + MAX_CHUNKS_PER_CALL - 1,
  );
  return services.chunkRepo
    .countByArtifactId(args.artifactId, ctx.workspaceId)
    .andThen((chunkCount) =>
      services.chunkRepo
        .findByArtifactIdRange(args.artifactId, ctx.workspaceId, from, to)
        .map((chunks) => ({
          found: chunkCount > 0,
          chunkCount,
          chunks: chunks.map((c) => {
            const span = readChunkSpan(c.metadata);
            return {
              id: c.id,
              index: c.index,
              content: c.content,
              span: span
                ? { startOffset: span.startOffset, endOffset: span.endOffset }
                : null,
            };
          }),
        })),
    );
};

export const artifactGetChunks = defineTool({
  name: "artifact_get_chunks",
  description: artifactGetChunksDescription,
  input: artifactGetChunksInput,
  output: artifactGetChunksOutput,
  writes: false,
  mutating: false,
  execute: executeArtifactGetChunks,
});
