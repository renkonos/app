import { okAsync, type ResultAsync } from "@onrails/result";
import { z } from "zod";
import { executeArtifactExtractGraph } from "./artifact-extract-graph";
import { executeArtifactIngest } from "./artifact-ingest";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const memoryRememberDescription =
  "Remember a piece of text in one call: ingest it as an artifact (store, " +
  "chunk, embed) AND extract its entities/relations into the graph. The " +
  "atomic 'add to memory' verb — use this instead of artifact_ingest + " +
  "artifact_extract_graph when you just want to remember something.";

export const memoryRememberInput = z.object({
  text: z
    .string()
    .min(1)
    .describe("The raw text (or conversation turn) to remember"),
  title: z
    .string()
    .optional()
    .describe("Optional title; defaults to the first line of the text"),
  type: z
    .string()
    .optional()
    .describe("Optional content type; defaults to 'memory'"),
});

export type MemoryRememberInput = z.infer<typeof memoryRememberInput>;

export const memoryRememberOutput = z.object({
  artifactId: z.uuid(),
  title: z.string(),
  type: z.string(),
  // ponytail: extraction summary is chunk-level (what the pipeline already
  // returns). Per-artifact entity/relation counts need a graph query that
  // doesn't exist yet — add it with #120 (forget cascades by artifact too).
  chunksTotal: z.number().int().nonnegative(),
  chunksExtracted: z.number().int().nonnegative(),
  /** Set when the text was stored but graph extraction failed. */
  extractionError: z.string().optional(),
});

export type MemoryRememberOutput = z.infer<typeof memoryRememberOutput>;

/** First non-empty line, trimmed to 80 chars; falls back to "Memory". */
function deriveTitle(text: string): string {
  const firstLine = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return firstLine ? firstLine.slice(0, 80) : "Memory";
}

export const executeMemoryRemember = (
  args: MemoryRememberInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<MemoryRememberOutput, Error> =>
  executeArtifactIngest(
    {
      title: args.title ?? deriveTitle(args.text),
      type: args.type ?? "memory",
      content: args.text,
      extractGraph: false,
    },
    services,
    ctx,
  ).andThen((ingested) =>
    executeArtifactExtractGraph(
      { artifactId: ingested.artifactId },
      services,
      ctx,
    )
      .map((extracted) => ({
        artifactId: ingested.artifactId,
        title: ingested.title,
        type: ingested.type,
        chunksTotal: extracted.chunksTotal,
        chunksExtracted: extracted.chunksExtracted,
      }))
      // The text is stored and searchable; a failed graph pass is partial
      // success, not a failed remember. artifact_extract_graph can retry it.
      .orElse((error) =>
        okAsync({
          artifactId: ingested.artifactId,
          title: ingested.title,
          type: ingested.type,
          chunksTotal: 0,
          chunksExtracted: 0,
          extractionError: error.message,
        }),
      ),
  );

export const memoryRemember = defineTool({
  name: "memory_remember",
  description: memoryRememberDescription,
  input: memoryRememberInput,
  output: memoryRememberOutput,
  writes: true,
  mutating: true,
  execute: executeMemoryRemember,
});
