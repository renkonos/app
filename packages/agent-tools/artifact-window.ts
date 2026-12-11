import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import { artifactTimeFilterInput, toWindowFilter } from "./artifact-filters";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

const DEFAULT_LIMIT = 200;
/**
 * Ten pages' worth of `artifact_list` in one query. Rows are metadata only
 * (no content), so the ceiling is about what a caller can usefully hold, not
 * about what Postgres can return — a folding caller (memory_query) wants the
 * whole window, a reading caller wants a page and should use `artifact_list`.
 */
const MAX_LIMIT = 1_000;

export const artifactWindowDescription =
  "Read one time window of artifact metadata (id, type, title, createdAt, " +
  "occurredAt) in a single query, newest first — use for 'everything since " +
  "X' jobs instead of looping artifact_list with offset. `timeField: " +
  "'occurred'` windows and sorts on when the content is about rather than " +
  "when it was ingested. Returns up to `limit` rows plus " +
  "`total`, the full count matching the filter, and `truncated` when the " +
  "window holds more than was returned. For counts alone, artifact_aggregate " +
  "is cheaper; for topical lookup, artifact_search.";

export const artifactWindowInput = artifactTimeFilterInput.extend({
  limit: z
    .number()
    .int()
    .positive()
    .max(MAX_LIMIT)
    .optional()
    .default(DEFAULT_LIMIT)
    .describe(
      `Max rows to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT})`,
    ),
});

export type ArtifactWindowInput = z.infer<typeof artifactWindowInput>;

export const artifactWindowOutput = z.object({
  artifacts: z.array(
    z.object({
      id: z.uuid(),
      type: z.string(),
      title: z.string(),
      createdAt: z.string().nullable(),
      /** Event time, when ingest found a signal for it; null otherwise. */
      occurredAt: z.string().nullable().optional(),
    }),
  ),
  /** Filter-wide total, so a caller knows what the window left out. */
  total: z.number().int().nonnegative(),
  truncated: z
    .boolean()
    .describe("More artifacts match than were returned; narrow the window"),
});

export type ArtifactWindowOutput = z.infer<typeof artifactWindowOutput>;

export const executeArtifactWindow = (
  args: ArtifactWindowInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactWindowOutput, Error> =>
  services.artifactRepo
    .listWindow(ctx.workspaceId, { ...toWindowFilter(args), limit: args.limit })
    .map(({ items, total }) => ({
      artifacts: items.map((a) => ({
        id: a.id,
        type: a.type,
        title: a.title,
        createdAt: a.createdAt?.toISOString() ?? null,
        occurredAt: a.occurredAt?.toISOString() ?? null,
      })),
      total,
      truncated: total > items.length,
    }));

export const artifactWindow = defineTool({
  name: "artifact_window",
  description: artifactWindowDescription,
  input: artifactWindowInput,
  output: artifactWindowOutput,
  writes: false,
  mutating: false,
  execute: executeArtifactWindow,
});
