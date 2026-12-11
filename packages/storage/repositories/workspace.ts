import {
  err,
  errAsync,
  ok,
  okAsync,
  type Result,
  type ResultAsync,
} from "@onrails/result";
import {
  asyncAfter,
  DEFAULT_WORKSPACE_ID,
  DEFAULT_WORKSPACE_NAME,
  DEFAULT_WORKSPACE_TIMEZONE,
  tryAsync,
  type Workspace,
  type WorkspaceCreateInput,
  type WorkspaceIconInput,
  type WorkspaceIconType,
  WorkspaceSchema,
  type WorkspaceUpdateInput,
} from "@renkonos/core";
import { asc, eq, sql } from "drizzle-orm";
import { type Db, parseFirstRowOr, Repository } from "../repo-kit";
import {
  artifacts,
  conversations,
  entities,
  ingestionJobs,
  podcastEpisodes,
  queryTraces,
  workspaces,
} from "../schema";

type WorkspaceRow = typeof workspaces.$inferSelect;

/** Tables `deleteWithCascade` clears directly, keyed by workspace. */
type WorkspaceScopedTable =
  | typeof artifacts
  | typeof entities
  | typeof conversations
  | typeof ingestionJobs
  | typeof queryTraces
  | typeof podcastEpisodes;

/** What a workspace deletion removed, for reporting rather than control flow. */
export type WorkspaceDeletion = {
  workspaceId: string;
  name: string;
  artifactsDeleted: number;
  entitiesDeleted: number;
  conversationsDeleted: number;
  ingestionJobsDeleted: number;
  queryTracesDeleted: number;
  podcastEpisodesDeleted: number;
};

const rowToWorkspace = (row: WorkspaceRow): Workspace =>
  WorkspaceSchema.parse({
    id: row.id,
    name: row.name,
    description: row.description ?? undefined,
    iconType: (row.iconType as WorkspaceIconType | null) ?? undefined,
    iconValue: row.iconValue ?? undefined,
    themeId: row.themeId ?? undefined,
    embeddingProvider:
      (row.embeddingProvider as Workspace["embeddingProvider"]) ?? undefined,
    embeddingModel: row.embeddingModel ?? undefined,
    timezone: row.timezone,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

/**
 * Rejects a timezone Postgres doesn't know, at the write boundary.
 *
 * The value ends up interpolated into the artifact bucketing expression as SQL
 * text rather than bound as a parameter (`groupKeyExpr` explains why it has
 * to be), so this check is load-bearing rather than cosmetic — and it is
 * cheaper to fail here, where a person typed the name, than at query time on
 * every aggregate. `pg_timezone_names` is the same catalog `AT TIME ZONE`
 * resolves against, so agreement is exact.
 */
const validateTimezone = (
  db: Db,
  timezone: string,
): ResultAsync<string, Error> =>
  tryAsync(
    db
      .execute(
        sql`SELECT 1 FROM pg_timezone_names WHERE name = ${timezone} LIMIT 1`,
      )
      .then((rows) => rows.length > 0),
  ).andThen((known) =>
    known
      ? okAsync(timezone)
      : errAsync(new Error(`unknown timezone: ${timezone}`)),
  );

/** Skips the catalog round trip when the write doesn't touch the timezone. */
const resolveTimezone = (
  db: Db,
  timezone: string | null | undefined,
  current: string,
): ResultAsync<string, Error> => {
  if (timezone === undefined) return okAsync(current);
  const next = timezone ?? DEFAULT_WORKSPACE_TIMEZONE;
  return next === current ? okAsync(next) : validateTimezone(db, next);
};

const iconToColumns = (
  icon: WorkspaceIconInput | null | undefined,
): Pick<WorkspaceRow, "iconType" | "iconValue"> =>
  !icon
    ? { iconType: null, iconValue: null }
    : { iconType: icon.type, iconValue: icon.value };

type WorkspacePatchSet = {
  name: string;
  description: string | null;
  iconType: string | null;
  iconValue: string | null;
  themeId: string | null;
  embeddingProvider: Workspace["embeddingProvider"] | null;
  embeddingModel: string | null;
  timezone: string;
};

/** Clear flag wins; otherwise an explicitly-passed value; otherwise keep current. */
const patchField = <T>(
  clear: boolean | undefined,
  next: T | null | undefined,
  current: T | null,
): T | null => (clear ? null : next !== undefined ? next : current);

function buildWorkspacePatchSet(
  existing: Workspace,
  input: WorkspaceUpdateInput,
  timezone: string,
): Result<WorkspacePatchSet, Error> {
  const name = input.name !== undefined ? input.name.trim() : existing.name;
  if (name.length === 0) {
    return err(new Error("workspace name must not be empty"));
  }
  const iconCols = input.clearIcon
    ? iconToColumns(null)
    : input.icon !== undefined
      ? iconToColumns(input.icon)
      : {
          iconType: existing.iconType ?? null,
          iconValue: existing.iconValue ?? null,
        };
  return ok({
    name,
    description: patchField(
      false,
      input.description !== undefined
        ? input.description?.trim() || null
        : undefined,
      existing.description ?? null,
    ),
    ...iconCols,
    themeId: patchField(
      input.clearThemeId,
      input.themeId,
      existing.themeId ?? null,
    ),
    embeddingProvider: patchField(
      input.clearEmbeddingDefaults,
      input.embeddingProvider,
      existing.embeddingProvider ?? null,
    ),
    embeddingModel: patchField(
      input.clearEmbeddingDefaults,
      input.embeddingModel !== undefined
        ? input.embeddingModel?.trim() || null
        : undefined,
      existing.embeddingModel ?? null,
    ),
    timezone,
  });
}

const persistWorkspacePatch = (
  db: Db,
  workspaceId: string,
  patch: WorkspacePatchSet,
): ResultAsync<Workspace, Error> =>
  tryAsync(
    db
      .update(workspaces)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(workspaces.id, workspaceId))
      .returning(),
  ).andThen(
    parseFirstRowOr(rowToWorkspace, `workspace not found: ${workspaceId}`),
  );

export class WorkspaceRepository extends Repository {
  list(): ResultAsync<Workspace[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(workspaces)
        .orderBy(asc(workspaces.name))
        .then((rows) => rows.map(rowToWorkspace)),
    );
  }

  findById(id: string): ResultAsync<Workspace | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, id))
        .limit(1)
        .then((rows) => (rows[0] ? rowToWorkspace(rows[0]) : null)),
    );
  }

  exists(id: string): ResultAsync<boolean, Error> {
    return this.findById(id).map((row) => row !== null);
  }

  create(input: WorkspaceCreateInput): ResultAsync<Workspace, Error> {
    const trimmed = input.name.trim();
    return trimmed.length === 0
      ? errAsync(new Error("workspace name must not be empty"))
      : resolveTimezone(
          this.db,
          input.timezone,
          DEFAULT_WORKSPACE_TIMEZONE,
        ).andThen((timezone) => {
          const now = new Date();
          return insertWorkspaceRow(this.db, {
            id: crypto.randomUUID(),
            name: trimmed,
            description: input.description?.trim() || null,
            ...iconToColumns(input.icon),
            themeId: input.themeId ?? null,
            embeddingProvider: input.embeddingProvider ?? null,
            embeddingModel: input.embeddingModel?.trim() || null,
            timezone,
            createdAt: now,
            updatedAt: now,
          });
        });
  }

  updateName(id: string, name: string): ResultAsync<Workspace, Error> {
    const trimmed = name.trim();
    return trimmed.length === 0
      ? errAsync(new Error("workspace name must not be empty"))
      : this.patch({ workspaceId: id, name: trimmed });
  }

  setImageIcon(id: string, iconValue: string): ResultAsync<Workspace, Error> {
    return tryAsync(
      this.db
        .update(workspaces)
        .set({
          iconType: "image",
          iconValue,
          updatedAt: new Date(),
        })
        .where(eq(workspaces.id, id))
        .returning(),
    ).andThen(parseFirstRowOr(rowToWorkspace, `workspace not found: ${id}`));
  }

  patch(input: WorkspaceUpdateInput): ResultAsync<Workspace, Error> {
    return this.findById(input.workspaceId).andThen((existing) =>
      !existing
        ? errAsync(new Error(`workspace not found: ${input.workspaceId}`))
        : resolveTimezone(this.db, input.timezone, existing.timezone).andThen(
            (timezone) =>
              asyncAfter(
                buildWorkspacePatchSet(existing, input, timezone),
                (patchSet) =>
                  persistWorkspacePatch(this.db, input.workspaceId, patchSet),
              ),
          ),
    );
  }

  /** Idempotent seed for the built-in Default workspace. */
  /**
   * Permanently deletes a workspace and everything scoped to it.
   *
   * Every `workspace_id` foreign key is `NO ACTION`, so a bare
   * `DELETE FROM workspaces` fails on the first child row — the children have
   * to go first, in dependency order. What does cascade is the intra-workspace
   * shape, which keeps that order short:
   *
   *   artifacts    → chunks → embeddings, evidence
   *   entities     → relations, evidence
   *   conversations→ messages
   *   ingestion_jobs → ingestion_job_events
   *
   * so deleting those four parents plus `query_traces` empties the workspace.
   * `ingestion_jobs.artifact_id` is `SET NULL` rather than cascading, which is
   * why jobs are deleted explicitly instead of falling out of the artifact
   * delete.
   *
   * All of it runs in one transaction: a partial delete would leave a
   * workspace that is unusable but still listed.
   *
   * Refuses the Default workspace — it is the fallback every unscoped write
   * lands in, and `ensureDefault` would silently recreate an empty one,
   * making the destruction look like a no-op.
   */
  deleteWithCascade(id: string): ResultAsync<WorkspaceDeletion, Error> {
    return id === DEFAULT_WORKSPACE_ID
      ? errAsync(
          new Error(
            "refusing to delete the Default workspace: it is the fallback for unscoped writes and would be recreated empty",
          ),
        )
      : tryAsync(
          this.db.transaction(async (tx) => {
            const existing = await tx.query.workspaces.findFirst({
              where: eq(workspaces.id, id),
            });
            if (!existing) {
              throw new Error(`workspace not found: ${id}`);
            }
            const countOf = async (table: WorkspaceScopedTable) => {
              const deleted = await tx
                .delete(table)
                .where(eq(table.workspaceId, id))
                .returning({ id: table.id });
              return deleted.length;
            };
            // Order matters; see the doc comment above.
            const artifactsDeleted = await countOf(artifacts);
            const entitiesDeleted = await countOf(entities);
            const conversationsDeleted = await countOf(conversations);
            const ingestionJobsDeleted = await countOf(ingestionJobs);
            const queryTracesDeleted = await countOf(queryTraces);
            // After conversations: the episode's `conversation_id` is SET NULL, so
            // the conversation delete leaves the episode row behind holding a
            // `workspace_id` reference.
            const podcastEpisodesDeleted = await countOf(podcastEpisodes);
            await tx.delete(workspaces).where(eq(workspaces.id, id));
            return {
              workspaceId: id,
              name: existing.name,
              artifactsDeleted,
              entitiesDeleted,
              conversationsDeleted,
              ingestionJobsDeleted,
              queryTracesDeleted,
              podcastEpisodesDeleted,
            };
          }),
        );
  }

  ensureDefault(): ResultAsync<Workspace, Error> {
    return this.findById(DEFAULT_WORKSPACE_ID).andThen((existing) => {
      if (existing) return okAsync(existing);
      const now = new Date();
      return insertWorkspaceRow(this.db, {
        id: DEFAULT_WORKSPACE_ID,
        name: DEFAULT_WORKSPACE_NAME,
        description: null,
        iconType: null,
        iconValue: null,
        themeId: null,
        embeddingProvider: null,
        embeddingModel: null,
        timezone: DEFAULT_WORKSPACE_TIMEZONE,
        createdAt: now,
        updatedAt: now,
      });
    });
  }
}

type WorkspaceInsertRow = {
  id: string;
  name: string;
  description: string | null;
  iconType: string | null;
  iconValue: string | null;
  themeId: string | null;
  embeddingProvider: string | null;
  embeddingModel: string | null;
  timezone: string;
  createdAt: Date;
  updatedAt: Date;
};

function insertWorkspaceRow(
  db: Db,
  row: WorkspaceInsertRow,
): ResultAsync<Workspace, Error> {
  return tryAsync(db.insert(workspaces).values(row).returning()).andThen(
    parseFirstRowOr(rowToWorkspace, "workspace insert returned no row"),
  );
}

export const requireWorkspace = (
  repo: WorkspaceRepository,
  workspaceId: string,
): ResultAsync<void, Error> =>
  repo
    .exists(workspaceId)
    .andThen((found) =>
      found
        ? okAsync(undefined)
        : errAsync(
            new Error(
              `unknown workspace id: ${workspaceId}. Create a workspace first (dashboard or workspace_create).`,
            ),
          ),
    );
