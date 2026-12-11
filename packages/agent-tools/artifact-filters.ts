import type { ArtifactWindowFilter } from "@renkonos/storage";
import { z } from "zod";

/**
 * ISO 8601 timestamp or bare date. Deliberately looser than
 * `z.string().datetime()` (which `workspace_drift` uses): the callers here are
 * models answering "since March" questions, and rejecting `"2026-03-01"` for
 * missing a time component costs a retry to say the same thing.
 */
const isoInstant = z
  .string()
  .refine(
    (s) => !Number.isNaN(Date.parse(s)),
    "must be an ISO 8601 date or datetime",
  );

/** Filter shared by `artifact_aggregate` and `artifact_window`. */
export const artifactTimeFilterInput = z.object({
  since: isoInstant
    .optional()
    .describe("Only artifacts created at or after this instant (inclusive)"),
  until: isoInstant
    .optional()
    .describe("Only artifacts created before this instant (exclusive)"),
  types: z
    .array(z.string())
    .min(1)
    .max(50)
    .optional()
    .describe(
      "Restrict to these artifact types (OR). Types are free-form per " +
        "workspace — memory_describe lists the ones that exist.",
    ),
  search: z
    .string()
    .optional()
    .describe("Case-insensitive title substring filter"),
  timeField: z
    .enum(["ingested", "occurred"])
    .optional()
    .describe(
      "Which timestamp since/until apply to. 'ingested' (default) is when " +
        "RenkonOS recorded the artifact; 'occurred' is when the content is " +
        "about — a 2019 journal imported today is 2019 under 'occurred' and " +
        "today under 'ingested'. Artifacts with no known event date fall " +
        "back to their ingest date rather than dropping out.",
    ),
});

export type ArtifactTimeFilterInput = z.infer<typeof artifactTimeFilterInput>;

export const toWindowFilter = (
  input: ArtifactTimeFilterInput,
): ArtifactWindowFilter => ({
  since: input.since ? new Date(input.since) : undefined,
  until: input.until ? new Date(input.until) : undefined,
  types: input.types,
  search: input.search,
  timeField: input.timeField,
});
