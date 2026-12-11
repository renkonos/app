import { z } from "zod";
import { InferenceProviderSchema } from "../llm/inference-provider";

/** Seeded on first DB setup; settings `defaultWorkspaceId` points here. */
export const DEFAULT_WORKSPACE_ID =
  "00000000-0000-4000-8000-000000000001" as const;

export const DEFAULT_WORKSPACE_NAME = "Default";

export const WorkspaceIconTypeSchema = z.enum(["emoji", "lucide", "image"]);

export type WorkspaceIconType = z.infer<typeof WorkspaceIconTypeSchema>;

/** Workspaces created before timezones existed, and any that never set one. */
export const DEFAULT_WORKSPACE_TIMEZONE = "UTC";

/**
 * Shape of an IANA zone name (`Pacific/Auckland`, `UTC`, `Etc/GMT+5`).
 *
 * Existence is checked separately against Postgres `pg_timezone_names` when a
 * workspace is written — this pattern only rules out anything that isn't a
 * zone name at all. It is deliberately strict about the character set rather
 * than merely descriptive: the stored value is interpolated into the artifact
 * bucketing expression as SQL text (it cannot be bound as a parameter and
 * still group — see `groupKeyExpr`), so "no quotes, no spaces, no escapes"
 * is a safety property, not formatting.
 */
const IANA_TIMEZONE_PATTERN = /^[A-Za-z][A-Za-z0-9+_-]*(?:\/[A-Za-z0-9+_-]+)*$/;

const MAX_TIMEZONE_CHARS = 64;

/** Shape check only — says nothing about whether the zone exists. */
export const isWorkspaceTimezoneShape = (value: string): boolean =>
  value.length <= MAX_TIMEZONE_CHARS && IANA_TIMEZONE_PATTERN.test(value);

export const WorkspaceTimezoneSchema = z
  .string()
  .refine(isWorkspaceTimezoneShape, "must be an IANA timezone name");

export const WorkspaceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  iconType: WorkspaceIconTypeSchema.optional(),
  iconValue: z.string().max(2048).optional(),
  themeId: z.string().max(64).optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().max(200).optional(),
  /** Frame for day/week/month bucketing and the agent's "yesterday". */
  timezone: WorkspaceTimezoneSchema.default(DEFAULT_WORKSPACE_TIMEZONE),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Workspace = z.infer<typeof WorkspaceSchema>;

/**
 * Wire form of a workspace: timestamps as ISO strings rather than `Date`.
 *
 * A tool's declared output schema is published to MCP clients as JSON Schema,
 * and `z.date()` has no JSON Schema representation — Zod throws on it, which
 * fails the entire `tools/list` response rather than just the offending tool's
 * entry, leaving a client with no tools at all. JSON transport stringifies
 * these anyway, so the DTO states what the client actually receives.
 */
export const WorkspaceDtoSchema = WorkspaceSchema.extend({
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type WorkspaceDto = z.infer<typeof WorkspaceDtoSchema>;

export const toWorkspaceDto = (workspace: Workspace): WorkspaceDto => ({
  ...workspace,
  createdAt: workspace.createdAt.toISOString(),
  updatedAt: workspace.updatedAt.toISOString(),
});

export const WorkspaceIdSchema = z.uuid();

export const WorkspaceIconInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("emoji"),
    value: z.string().min(1).max(8),
  }),
  z.object({
    type: z.literal("lucide"),
    value: z.string().min(1).max(64),
  }),
]);

export type WorkspaceIconInput = z.infer<typeof WorkspaceIconInputSchema>;

export const WorkspaceCreateInputSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  icon: WorkspaceIconInputSchema.optional(),
  themeId: z.string().max(64).optional(),
  embeddingProvider: InferenceProviderSchema.optional(),
  embeddingModel: z.string().max(200).optional(),
  timezone: WorkspaceTimezoneSchema.optional(),
});

export type WorkspaceCreateInput = z.infer<typeof WorkspaceCreateInputSchema>;

export const WorkspaceUpdateInputSchema = z
  .object({
    workspaceId: z.uuid(),
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(500).nullable().optional(),
    icon: WorkspaceIconInputSchema.nullable().optional(),
    themeId: z.string().max(64).nullable().optional(),
    embeddingProvider: InferenceProviderSchema.nullable().optional(),
    embeddingModel: z.string().max(200).nullable().optional(),
    /** `null` resets to {@link DEFAULT_WORKSPACE_TIMEZONE}; the column is not nullable. */
    timezone: WorkspaceTimezoneSchema.nullable().optional(),
    clearIcon: z.boolean().optional(),
    clearThemeId: z.boolean().optional(),
    clearEmbeddingDefaults: z.boolean().optional(),
  })
  .strict();

export type WorkspaceUpdateInput = z.infer<typeof WorkspaceUpdateInputSchema>;

/**
 * Structural delta of a workspace since a timestamp — what artifacts,
 * entities, and relations appeared. Each collection caps its returned
 * `items` and reports the full `total` so callers know when there's
 * more than the sample. Drives the `workspace_drift` tool and the
 * dashboard activity feed off one query path.
 */
const driftCollection = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ total: z.number().int().nonnegative(), items: z.array(item) });

export const WorkspaceDriftSchema = z.object({
  since: z.string(),
  artifacts: driftCollection(
    z.object({
      id: z.string(),
      title: z.string(),
      type: z.string(),
      createdAt: z.string(),
    }),
  ),
  entities: driftCollection(
    z.object({
      id: z.string(),
      name: z.string(),
      type: z.string(),
      createdAt: z.string(),
    }),
  ),
  relations: driftCollection(
    z.object({
      id: z.string(),
      type: z.string(),
      fromId: z.string(),
      toId: z.string(),
      fromName: z.string().nullable(),
      toName: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

export type WorkspaceDrift = z.infer<typeof WorkspaceDriftSchema>;
