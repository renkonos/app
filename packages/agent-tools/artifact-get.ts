import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactGetDescription =
  "Read a specific artifact by its id, returning its title, type, metadata, " +
  "and stored content. Use this when an exact artifact is referenced (e.g. " +
  "the user pointed at one); use artifact_search instead to find artifacts " +
  "by topic.";

export const artifactGetInput = z.object({
  artifactId: z.string().describe("The id of the artifact to read"),
  /**
   * Cap on returned content length so reading a large artifact (a long web
   * page or source file) can't blow the model's context. Content beyond
   * this is truncated and flagged; the full length is always reported.
   */
  maxChars: z
    .number()
    .int()
    .positive()
    .optional()
    .default(20_000)
    .describe(
      "Max characters of content to return (default 20000). For larger " +
        "artifacts, page through artifact_get_chunks instead of raising this.",
    ),
});

export type ArtifactGetInput = z.infer<typeof artifactGetInput>;

export const artifactGetOutput = z.object({
  /** False when no artifact with this id exists in the workspace. */
  found: z.boolean(),
  artifact: z
    .object({
      id: z.uuid(),
      type: z.string(),
      title: z.string(),
      /** Stored payload, truncated to the request's `maxChars`. */
      content: z.string(),
      /** True when `content` was cut to fit `maxChars`. */
      contentTruncated: z.boolean(),
      /** Full untruncated length, so the caller knows what it's missing. */
      contentLength: z.number().int().nonnegative(),
      metadata: z.unknown(),
      createdAt: z.string(),
    })
    .optional(),
});

export type ArtifactGetOutput = z.infer<typeof artifactGetOutput>;

export const executeArtifactGet = (
  args: ArtifactGetInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactGetOutput, Error> =>
  services.artifactRepo
    .findById(args.artifactId, ctx.workspaceId)
    .map((artifact) => {
      if (!artifact) return { found: false };
      const content = artifact.content ?? "";
      const contentTruncated = content.length > args.maxChars;
      return {
        found: true,
        artifact: {
          id: artifact.id,
          type: artifact.type,
          title: artifact.title,
          content: contentTruncated ? content.slice(0, args.maxChars) : content,
          contentTruncated,
          contentLength: content.length,
          metadata: artifact.metadata ?? null,
          createdAt: artifact.createdAt.toISOString(),
        },
      };
    });

export const artifactGet = defineTool({
  name: "artifact_get",
  description: artifactGetDescription,
  input: artifactGetInput,
  output: artifactGetOutput,
  writes: false,
  mutating: false,
  execute: executeArtifactGet,
});
