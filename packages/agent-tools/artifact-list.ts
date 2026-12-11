import { okAsync, type ResultAsync } from "@onrails/result";
import { z } from "zod";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactListDescription =
  "Browse artifacts in the workspace, newest first, with pagination. Use " +
  "to see what the knowledge base contains or what was recently added; " +
  "use artifact_search to find content by topic. If a `type` filter " +
  "returns zero results, the response includes `availableTypes` — the " +
  "type strings that actually exist in this workspace — since types are " +
  "free-form per workspace (not a fixed set); check that list before " +
  "concluding the workspace has none of that content. For counts or " +
  "per-type/per-period totals use artifact_aggregate, and for a whole time " +
  "window in one call use artifact_window — neither needs an offset loop.";

export const artifactListInput = z.object({
  type: z.string().optional().describe("Filter by artifact type"),
  search: z
    .string()
    .optional()
    .describe("Case-insensitive title substring filter"),
  limit: z
    .number()
    .int()
    .positive()
    .max(100)
    .optional()
    .default(20)
    .describe("Page size (default 20, max 100)"),
  offset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .default(0)
    .describe("Rows to skip; page with offset += limit until total"),
});

export type ArtifactListInput = z.infer<typeof artifactListInput>;

export const artifactListOutput = z.object({
  artifacts: z.array(
    z.object({
      id: z.uuid(),
      type: z.string(),
      title: z.string(),
      createdAt: z.string().nullable(),
    }),
  ),
  /** Filter-wide total, so callers know when they've paged to the end. */
  total: z.number().int().nonnegative(),
  /**
   * Distinct types that do exist in the workspace, only present when
   * `type` was passed and matched zero artifacts — lets a caller that
   * guessed the wrong type string self-correct instead of concluding the
   * workspace has none of that content.
   */
  availableTypes: z.array(z.string()).optional(),
});

export type ArtifactListOutput = z.infer<typeof artifactListOutput>;

export const executeArtifactList = (
  args: ArtifactListInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactListOutput, Error> =>
  services.artifactRepo
    .listPaginated(ctx.workspaceId, {
      type: args.type,
      search: args.search,
      limit: args.limit,
      offset: args.offset,
    })
    .andThen(({ items, total }) => {
      const base = {
        artifacts: items.map((a) => ({
          id: a.id,
          type: a.type,
          title: a.title,
          createdAt: a.createdAt?.toISOString() ?? null,
        })),
        total,
      };
      return !args.type || total > 0
        ? okAsync(base)
        : services.artifactRepo
            .distinctTypes(ctx.workspaceId)
            .map((availableTypes) => ({ ...base, availableTypes }));
    });

export const artifactList = defineTool({
  name: "artifact_list",
  description: artifactListDescription,
  input: artifactListInput,
  output: artifactListOutput,
  writes: false,
  mutating: false,
  // Every field is optional; models routinely pass placeholder nulls or a
  // positional-looking `{ type: "", search: "" }` to fill the shape.
  inputExamples: [
    { limit: 50 },
    { type: "markdown", search: "adr", limit: 20 },
  ],
  execute: executeArtifactList,
});
