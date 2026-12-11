import type { ResultAsync } from "@onrails/result";
import { z } from "zod";
import { artifactTimeFilterInput, toWindowFilter } from "./artifact-filters";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const artifactAggregateDescription =
  "Count artifacts per group in one query — use instead of paging " +
  "artifact_list and counting the rows yourself. Group by `type`, by " +
  "created-at day/week/month for an ingest timeline, or by occurred-at " +
  "day/week/month for a timeline of when the content is actually about " +
  "(a 2019 journal imported today buckets under 2019). Optional `since`/" +
  "`until`/`types`/`search` filters narrow what is counted, and an " +
  "`occurredAt:*` grouping moves them onto event time too unless " +
  "`timeField` says otherwise. Returns the groups plus `total`, the " +
  "filter-wide artifact count, which stays exact even when the group list " +
  "is truncated, and `timezone`, the workspace's zone that day/week/month " +
  "boundaries were cut on.";

export const artifactAggregateInput = artifactTimeFilterInput.extend({
  groupBy: z
    .enum([
      "type",
      "createdAt:day",
      "createdAt:week",
      "createdAt:month",
      "occurredAt:day",
      "occurredAt:week",
      "occurredAt:month",
    ])
    .describe(
      "Grouping key; time buckets are truncated in the workspace's timezone",
    ),
});

export type ArtifactAggregateInput = z.infer<typeof artifactAggregateInput>;

export const artifactAggregateOutput = z.object({
  groups: z.array(
    z.object({
      /** Type string, or the bucket start as `YYYY-MM-DD` / `YYYY-MM`. */
      key: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
  /** Artifacts matching the filter, independent of `truncated`. */
  total: z.number().int().nonnegative(),
  truncated: z
    .boolean()
    .describe("Too many groups to return; the smallest/oldest were dropped"),
  timezone: z
    .string()
    .optional()
    .describe(
      "IANA zone the time buckets were cut in; absent when grouping by type",
    ),
});

export type ArtifactAggregateOutput = z.infer<typeof artifactAggregateOutput>;

export const executeArtifactAggregate = (
  args: ArtifactAggregateInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ArtifactAggregateOutput, Error> =>
  services.artifactRepo.aggregate(
    ctx.workspaceId,
    args.groupBy,
    toWindowFilter(args),
  );

export const artifactAggregate = defineTool({
  name: "artifact_aggregate",
  description: artifactAggregateDescription,
  input: artifactAggregateInput,
  output: artifactAggregateOutput,
  writes: false,
  mutating: false,
  execute: executeArtifactAggregate,
});
