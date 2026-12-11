import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import {
  type Artifact,
  ArtifactSchema,
  type Chunk,
  ChunkSchema,
  DEFAULT_WORKSPACE_TIMEZONE,
  tryAsync,
} from "@renkonos/core";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  ne,
  sql,
} from "drizzle-orm";
import {
  type Paged,
  parseFirstRowOr,
  parseRowOrNull,
  Repository,
  withValidated,
} from "../repo-kit";
import {
  artifacts,
  chunks,
  embeddings,
  entities,
  evidence,
  relations,
} from "../schema";
import { truncatedInZone, workspaceTimezone } from "./workspace-timezone";

const rowToArtifact = (row: typeof artifacts.$inferSelect): Artifact =>
  ArtifactSchema.parse(row);

const rowToChunk = (row: typeof chunks.$inferSelect): Chunk =>
  ChunkSchema.parse(row);

/** Fields an in-place artifact content update may set; see {@link ArtifactRepository.updateContent}. */
export type UpdateArtifactContentFields = {
  content: string;
  contentHash: string;
  title?: string;
  type?: string;
  metadata?: Record<string, unknown>;
};

/**
 * Descriptor fields an artifact can be re-titled / re-typed / re-tagged with,
 * independently of its content; see {@link ArtifactRepository.patch}.
 */
export type PatchArtifactFields = {
  title?: string;
  type?: string;
  metadata?: Record<string, unknown>;
};

/**
 * Column set for the descriptor fields, omitting the ones the caller left
 * unset so an update never overwrites a column with `undefined`. Shared by the
 * three write paths that accept them.
 */
const descriptorSet = (fields: PatchArtifactFields) => ({
  ...(fields.title !== undefined ? { title: fields.title } : {}),
  ...(fields.type !== undefined ? { type: fields.type } : {}),
  ...(fields.metadata !== undefined ? { metadata: fields.metadata } : {}),
});

export type CreateWithChunksResult = {
  artifact: Artifact;
  chunks: Chunk[];
  /**
   * `true` when this call inserted a fresh artifact + chunks; `false` when
   * a row matching `(workspace_id, content_hash)` already existed and we
   * returned its data instead. Callers use this to short-circuit the rest
   * of the ingestion pipeline (embedding, graph extraction) on a hash
   * collision so a retry doesn't waste compute or duplicate work.
   */
  isNew: boolean;
};

export type ReplaceContentWithChunksResult = {
  artifact: Artifact;
  chunks: Chunk[];
};

/** `metadata->>'repo'` for the artifact, or null when not git-sourced. */
const repoExpr = sql<string | null>`${artifacts.metadata} ->> 'repo'`;
const isGitSourced = sql`${artifacts.metadata} ->> 'source' = 'git'`;

/**
 * Hard cap on tree-view rows (no pagination); the tree view trades
 * pagination for the full hierarchy, bounded here.
 */
const TREE_LIMIT = 5000;

export type ArtifactListRow = {
  id: string;
  type: string;
  title: string;
  createdAt: Date | null;
  /** Event time, when a signal was found at ingest (issue #250). */
  occurredAt?: Date | null;
};

export type ListArtifactsFilter = {
  search?: string;
  /** Restrict to artifacts cloned from this `owner/name` repo. */
  repo?: string;
  /** Restrict to one artifact type (e.g. "note", "web_page"). */
  type?: string;
  limit: number;
  offset: number;
};

export type RepoGroup = { repo: string; count: number };

/**
 * Which timestamp a temporal read is about (issue #250): `ingested` is
 * `created_at`, when RenkonOS learned the artifact; `occurred` is the event
 * time the content is about. Defaults to `ingested` everywhere, so existing
 * callers keep their present meaning.
 */
export type ArtifactTimeField = "ingested" | "occurred";

/**
 * Shared filter for the two set-shaped reads (`aggregate`, `listWindow`).
 * `since` is inclusive, `until` exclusive, both compared against the
 * {@link ArtifactTimeField} in play; `types` is an OR over exact type strings.
 */
export type ArtifactWindowFilter = {
  since?: Date;
  until?: Date;
  types?: string[];
  search?: string;
  timeField?: ArtifactTimeField;
};

export type ArtifactWindowPage = ArtifactWindowFilter & { limit: number };

export type ArtifactGroupBy =
  | "type"
  | "createdAt:day"
  | "createdAt:week"
  | "createdAt:month"
  | "occurredAt:day"
  | "occurredAt:week"
  | "occurredAt:month";

export type ArtifactGroup = { key: string; count: number };

export type ArtifactAggregate = {
  groups: ArtifactGroup[];
  /** Filter-wide artifact count, unaffected by group truncation. */
  total: number;
  /** More than {@link MAX_AGGREGATE_GROUPS} groups matched; the tail is cut. */
  truncated: boolean;
  /**
   * Zone the buckets were truncated in. Absent for `type`, which has no time
   * axis; present otherwise so a bucket set says what frame it is in rather
   * than leaving the reader to assume UTC.
   */
  timezone?: string;
};

/**
 * Group cap for `aggregate`. A day bucket over a multi-year workspace can
 * produce thousands of rows, and the caller is usually an LLM that pays for
 * every one of them. `total` comes from a window function rather than summing
 * the groups, so it stays exact when the tail is cut.
 */
export const MAX_AGGREGATE_GROUPS = 500;

export type ArtifactTreeFilter = {
  /** Restrict to artifacts cloned from this `owner/name` repo. */
  repo?: string;
};

/** Artifact with its source path/repo, for building the tree view. */
export type ArtifactTreeItem = {
  id: string;
  title: string;
  type: string;
  repo: string | null;
  path: string | null;
};

export type ArtifactStats = {
  chunkCount: number;
  embeddingCount: number;
  entityCount: number;
  relationCount: number;
};

type CountRow = { n: number };
const firstCount = (rows: CountRow[]): number => Number(rows[0]?.n ?? 0);

const artifactListFilters = (
  workspaceId: string,
  filter: ListArtifactsFilter,
) => {
  const conds = [eq(artifacts.workspaceId, workspaceId)];
  if (filter.search) conds.push(ilike(artifacts.title, `%${filter.search}%`));
  if (filter.repo) conds.push(sql`${repoExpr} = ${filter.repo}`);
  if (filter.type) conds.push(eq(artifacts.type, filter.type));
  return conds;
};

/**
 * The timestamp a temporal read compares against. Event time coalesces to
 * ingest time so an artifact with no known event date still lands in a
 * window rather than vanishing from every one of them.
 */
const timeExpr = (timeField: ArtifactTimeField = "ingested") =>
  timeField === "occurred"
    ? sql`coalesce(${artifacts.occurredAt}, ${artifacts.createdAt})`
    : sql`${artifacts.createdAt}`;

const artifactWindowFilters = (
  workspaceId: string,
  filter: ArtifactWindowFilter,
) => {
  const at = timeExpr(filter.timeField);
  const conds = [eq(artifacts.workspaceId, workspaceId)];
  // Explicit ::timestamptz cast, not a bound Date: through a raw `sql`
  // fragment the parameter arrives untyped and Postgres parses it as `date`
  // (22007). Matches `artifactScopeSql`, which casts for the same reason.
  if (filter.since)
    conds.push(sql`${at} >= ${filter.since.toISOString()}::timestamptz`);
  if (filter.until)
    conds.push(sql`${at} < ${filter.until.toISOString()}::timestamptz`);
  if (filter.types?.length) conds.push(inArray(artifacts.type, filter.types));
  if (filter.search) conds.push(ilike(artifacts.title, `%${filter.search}%`));
  return conds;
};

/** The `occurredAt:*` buckets group on event time, `createdAt:*` on ingest. */
const groupByTimeField = (groupBy: ArtifactGroupBy): ArtifactTimeField =>
  groupBy.startsWith("occurredAt") ? "occurred" : "ingested";

/**
 * Grouping key as a SQL expression. Time buckets are truncated in the
 * workspace's timezone explicitly rather than in the session timezone, so the
 * same workspace aggregates identically whatever the connection is set to.
 *
 * `timezone` is interpolated as SQL text for the same reason `format` is (see
 * below); `truncatedInZone` carries the gate that keeps that safe.
 */
const groupKeyExpr = (groupBy: ArtifactGroupBy, timezone: string) => {
  if (groupBy === "type") return sql<string>`${artifacts.type}`;
  const [, granularity] = groupBy.split(":");
  const [unit, format] =
    granularity === "month"
      ? (["month", "YYYY-MM"] as const)
      : granularity === "week"
        ? (["week", "YYYY-MM-DD"] as const)
        : (["day", "YYYY-MM-DD"] as const);
  // Interpolated, not bound: as parameters, the copies of this expression in
  // SELECT and GROUP BY are distinct nodes to Postgres and the query fails to
  // group (42803). `format` comes from the closed `ArtifactGroupBy` union.
  const bucket = truncatedInZone(
    unit,
    timeExpr(groupByTimeField(groupBy)),
    timezone,
  );
  return sql<string>`to_char(${bucket}, '${sql.raw(format)}')`;
};

export class ArtifactRepository extends Repository {
  create(artifact: Artifact): ResultAsync<void, Error> {
    return withValidated(
      () => ArtifactSchema.parse(artifact),
      (validated) =>
        tryAsync(
          this.db
            .insert(artifacts)
            .values(validated)
            .then(() => undefined),
        ),
    );
  }

  /**
   * Atomically inserts the artifact and its initial chunks, OR — when
   * a row matching the (workspace_id, content_hash) UNIQUE already exists —
   * returns the existing artifact along with whatever chunks were
   * persisted by the prior ingest.
   *
   * This is the idempotency boundary for ingestion: if a previous run
   * succeeded in writing the artifact/chunks but failed late (graph
   * extraction errored, network dropped), the dashboard's retry maps to
   * the same artifact instead of producing a duplicate.
   *
   * Both inserts run inside a single Postgres transaction so a chunk
   * insert failure rolls back the artifact too — no orphan artifacts
   * with no chunks.
   */
  createWithChunks(
    artifact: Artifact,
    chunkData: Chunk[],
  ): ResultAsync<CreateWithChunksResult, Error> {
    return withValidated(
      () => {
        ArtifactSchema.parse(artifact);
        for (const c of chunkData) ChunkSchema.parse(c);
      },
      () =>
        tryAsync(
          this.db.transaction(async (tx) => {
            const [insertedRow] = await tx
              .insert(artifacts)
              .values(artifact)
              .onConflictDoNothing({
                target: [artifacts.workspaceId, artifacts.contentHash],
              })
              .returning();
            if (insertedRow) {
              if (chunkData.length > 0) {
                await tx.insert(chunks).values(chunkData);
              }
              return {
                artifact: rowToArtifact(insertedRow),
                chunks: chunkData,
                isNew: true,
              };
            }

            // Conflict path: the artifact existed. Read its row + chunks so
            // the caller can resume / short-circuit on the existing state.
            const existing = await tx.query.artifacts.findFirst({
              where: and(
                eq(artifacts.workspaceId, artifact.workspaceId),
                eq(artifacts.contentHash, artifact.contentHash),
              ),
            });
            if (!existing) {
              throw new Error(
                "createWithChunks: row vanished after conflict — concurrent delete?",
              );
            }
            const existingChunks = await tx.query.chunks.findMany({
              where: and(
                eq(chunks.artifactId, existing.id),
                eq(chunks.workspaceId, artifact.workspaceId),
              ),
              orderBy: (c, { asc }) => [asc(c.index)],
            });
            return {
              artifact: rowToArtifact(existing),
              chunks: existingChunks.map(rowToChunk),
              isNew: false,
            };
          }),
        ),
    );
  }

  /**
   * Replaces an existing artifact's content in place — the explicit-update
   * path for re-ingesting a revised source (issue #26). Updates
   * `content` / `content_hash` / `updated_at` (and `title` / `metadata`
   * when supplied) on the row matching `(id, workspaceId)`, returning the
   * refreshed artifact.
   *
   * Runs in a transaction that first guards the
   * `(workspace_id, content_hash)` UNIQUE: if the new hash already belongs
   * to a *different* artifact, the revision would collide with an existing
   * one, so we fail with a clear Err instead of letting the raw constraint
   * violation surface (or silently merging two artifacts). Re-applying the
   * artifact's own current hash is fine (idempotent no-op-ish update).
   *
   * Chunk/evidence cleanup is the caller's job — the ingestion service
   * deletes the old chunks (FK cascade clears embeddings + evidence) before
   * re-chunking, then sweeps orphan entities. This method only touches the
   * artifact row.
   */
  updateContent(
    id: string,
    workspaceId: string,
    fields: UpdateArtifactContentFields,
  ): ResultAsync<Artifact, Error> {
    return tryAsync(
      this.db.transaction(async (tx) => {
        const conflict = await tx.query.artifacts.findFirst({
          where: and(
            eq(artifacts.workspaceId, workspaceId),
            eq(artifacts.contentHash, fields.contentHash),
            ne(artifacts.id, id),
          ),
        });
        if (conflict) {
          throw new Error(
            `updateContent: revised content_hash already belongs to artifact ${conflict.id} in this workspace — refusing to collide`,
          );
        }
        const [row] = await tx
          .update(artifacts)
          .set({
            content: fields.content,
            contentHash: fields.contentHash,
            ...descriptorSet(fields),
            updatedAt: new Date(),
          })
          .where(
            and(eq(artifacts.id, id), eq(artifacts.workspaceId, workspaceId)),
          )
          .returning();
        if (!row) {
          throw new Error(
            `updateContent: artifact ${id} not found in workspace ${workspaceId}`,
          );
        }
        return rowToArtifact(row);
      }),
    );
  }

  /**
   * Atomically replaces an artifact's content and its chunk set in one
   * transaction: delete stale chunks (FK cascade clears their embeddings +
   * evidence), update content/hash on the `(id, workspaceId)` row, insert the
   * fresh chunks. A failure at any step — including the chunk insert — rolls
   * the whole thing back, so a partial replace can never leave the artifact
   * carrying the new hash with zero (or stale) chunks. That invariant is what
   * keeps the ingest hash-match short-circuit from resuming into a no-op.
   *
   * Guards the same `(workspace_id, content_hash)` collision as
   * {@link updateContent} before writing.
   */
  replaceContentWithChunks(
    id: string,
    workspaceId: string,
    fields: UpdateArtifactContentFields,
    chunkData: Chunk[],
  ): ResultAsync<ReplaceContentWithChunksResult, Error> {
    return withValidated(
      () => {
        for (const c of chunkData) ChunkSchema.parse(c);
      },
      () =>
        tryAsync(
          this.db.transaction(async (tx) => {
            const conflict = await tx.query.artifacts.findFirst({
              where: and(
                eq(artifacts.workspaceId, workspaceId),
                eq(artifacts.contentHash, fields.contentHash),
                ne(artifacts.id, id),
              ),
            });
            if (conflict) {
              throw new Error(
                `replaceContentWithChunks: revised content_hash already belongs to artifact ${conflict.id} in workspace — refusing to collide`,
              );
            }

            await tx
              .delete(chunks)
              .where(
                and(
                  eq(chunks.artifactId, id),
                  eq(chunks.workspaceId, workspaceId),
                ),
              );

            const [row] = await tx
              .update(artifacts)
              .set({
                content: fields.content,
                contentHash: fields.contentHash,
                ...descriptorSet(fields),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(artifacts.id, id),
                  eq(artifacts.workspaceId, workspaceId),
                ),
              )
              .returning();
            if (!row) {
              throw new Error(
                `replaceContentWithChunks: artifact ${id} not found in workspace ${workspaceId}`,
              );
            }

            if (chunkData.length > 0) {
              await tx.insert(chunks).values(chunkData);
            }

            return { artifact: rowToArtifact(row), chunks: chunkData };
          }),
        ),
    );
  }

  /**
   * Updates an artifact's descriptor fields — title, type, metadata — without
   * touching its content, chunks, or embeddings.
   *
   * Safe to do as a bare row update because nothing derives from these at
   * ingest time: the chunker feeds `content` verbatim, graph extraction reads
   * chunk text only, and every read of a title joins it live (lexical search
   * weights the generated `title_tsv` column at query time; DTO hydration
   * joins the artifact row). So a rename needs no re-chunk, re-embed or
   * re-extract — which is the whole point, since routing one through the
   * ingestion pipeline costs a full GPU pass.
   *
   * Unlike {@link updateContent}, this never writes `content_hash`, so it
   * cannot collide with the `(workspace_id, content_hash)` unique constraint
   * and needs none of that method's conflict guarding.
   *
   * An empty patch is an error rather than a no-op `UPDATE` that only bumps
   * `updatedAt` — a caller that passed nothing meant something.
   */
  patch(
    id: string,
    workspaceId: string,
    fields: PatchArtifactFields,
  ): ResultAsync<Artifact, Error> {
    const set = descriptorSet(fields);
    return Object.keys(set).length === 0
      ? errAsync(
          new Error(
            `patch: no fields to update on artifact ${id} — supply at least one of title, type, metadata`,
          ),
        )
      : tryAsync(
          this.db
            .update(artifacts)
            .set({ ...set, updatedAt: new Date() })
            .where(
              and(eq(artifacts.id, id), eq(artifacts.workspaceId, workspaceId)),
            )
            .returning(),
        ).andThen(
          parseFirstRowOr(
            rowToArtifact,
            `patch: artifact ${id} not found in workspace ${workspaceId}`,
          ),
        );
  }

  /**
   * Records where an artifact's original bytes were persisted (issue #196).
   * Called after the durable copy lands, so a crash between copy and update
   * leaves an orphan file (re-ingest overwrites it), never a dangling path.
   */
  setOriginal(
    id: string,
    workspaceId: string,
    sourcePath: string,
    mimeType: string,
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(artifacts)
        .set({ sourcePath, mimeType, updatedAt: new Date() })
        .where(
          and(eq(artifacts.id, id), eq(artifacts.workspaceId, workspaceId)),
        )
        .then(() => undefined),
    );
  }

  findById(
    id: string,
    workspaceId: string,
  ): ResultAsync<Artifact | null, Error> {
    return tryAsync(
      this.db.query.artifacts.findFirst({
        where: and(
          eq(artifacts.id, id),
          eq(artifacts.workspaceId, workspaceId),
        ),
      }),
    ).andThen(parseRowOrNull(rowToArtifact));
  }

  /**
   * Looks up an artifact by the caller-supplied idempotency key stashed at
   * `metadata.externalKey` — backs `artifact_upsert`'s create-or-update
   * decision (issue #217 observation 1) without requiring the caller to
   * track RenkonOS's own artifact ids across repeated ingests of the same
   * external source.
   */
  findByExternalKey(
    workspaceId: string,
    externalKey: string,
  ): ResultAsync<Artifact | null, Error> {
    return tryAsync(
      this.db.query.artifacts.findFirst({
        where: and(
          eq(artifacts.workspaceId, workspaceId),
          sql`${artifacts.metadata} ->> 'externalKey' = ${externalKey}`,
        ),
      }),
    ).andThen(parseRowOrNull(rowToArtifact));
  }

  delete(id: string, workspaceId: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .delete(artifacts)
        .where(
          and(eq(artifacts.id, id), eq(artifacts.workspaceId, workspaceId)),
        )
        .then(() => undefined),
    );
  }

  /**
   * Distinct artifact types actually present in the workspace, most common
   * first. Used to help a caller whose `type` filter matched nothing tell
   * "wrong value" apart from "genuinely empty" (issue: `memory_query`
   * guessing `"journal"` instead of the real `"daily-journal"` silently
   * read as "no journal entries").
   */
  distinctTypes(workspaceId: string): ResultAsync<string[], Error> {
    return tryAsync(
      this.db
        .select({ type: artifacts.type, count: count() })
        .from(artifacts)
        .where(eq(artifacts.workspaceId, workspaceId))
        .groupBy(artifacts.type)
        .orderBy(desc(count()))
        .then((rows) => rows.map((r) => r.type)),
    );
  }

  /** One page of artifact list rows plus the filter-wide total. */
  listPaginated(
    workspaceId: string,
    filter: ListArtifactsFilter,
  ): ResultAsync<Paged<ArtifactListRow>, Error> {
    const conds = artifactListFilters(workspaceId, filter);
    const db = this.db;
    return tryAsync(
      Promise.all([
        db
          .select({
            id: artifacts.id,
            type: artifacts.type,
            title: artifacts.title,
            createdAt: artifacts.createdAt,
          })
          .from(artifacts)
          .where(and(...conds))
          .orderBy(desc(artifacts.createdAt))
          .limit(filter.limit)
          .offset(filter.offset),
        db
          .select({ total: count() })
          .from(artifacts)
          .where(and(...conds)),
      ]).then(([items, [countResult]]) => ({
        items,
        total: countResult?.total ?? 0,
      })),
    );
  }

  /**
   * Counts per group in a single Postgres query — the set-shaped counterpart
   * to `listPaginated`, which can only answer "how many of each" by paging
   * every row into the caller and folding there (issue #246).
   *
   * `total` is a window function over the same aggregate, not a second count
   * query and not a sum of the returned groups: one round trip, and the
   * number stays exact when the group list is truncated.
   *
   * An `occurredAt:*` grouping also moves `since`/`until` onto event time
   * unless the caller says otherwise — bucketing by one axis while filtering
   * on the other is almost always a mistake, and asking for it explicitly is
   * still possible via `filter.timeField`.
   */
  aggregate(
    workspaceId: string,
    groupBy: ArtifactGroupBy,
    filter: ArtifactWindowFilter = {},
  ): ResultAsync<ArtifactAggregate, Error> {
    return groupBy === "type"
      ? this.aggregateIn(
          workspaceId,
          groupBy,
          filter,
          DEFAULT_WORKSPACE_TIMEZONE,
        )
      : workspaceTimezone(this.db, workspaceId).andThen((timezone) =>
          this.aggregateIn(workspaceId, groupBy, filter, timezone).map(
            (aggregate) => ({ ...aggregate, timezone }),
          ),
        );
  }

  private aggregateIn(
    workspaceId: string,
    groupBy: ArtifactGroupBy,
    filter: ArtifactWindowFilter,
    timezone: string,
  ): ResultAsync<ArtifactAggregate, Error> {
    const key = groupKeyExpr(groupBy, timezone);
    const conds = artifactWindowFilters(workspaceId, {
      ...filter,
      timeField: filter.timeField ?? groupByTimeField(groupBy),
    });
    // Most-common-first reads best for types; newest-first for time buckets.
    const order =
      groupBy === "type" ? sql`count(*) DESC, ${key} ASC` : sql`${key} DESC`;
    return tryAsync(
      this.db
        .select({
          key,
          count: sql<number>`count(*)::int`,
          total: sql<number>`(sum(count(*)) OVER ())::int`,
        })
        .from(artifacts)
        .where(and(...conds))
        .groupBy(key)
        .orderBy(order)
        .limit(MAX_AGGREGATE_GROUPS + 1)
        .then((rows) => ({
          groups: rows
            .slice(0, MAX_AGGREGATE_GROUPS)
            .map((r) => ({ key: r.key, count: r.count })),
          total: rows[0]?.total ?? 0,
          truncated: rows.length > MAX_AGGREGATE_GROUPS,
        })),
    );
  }

  /**
   * One bounded time window of list rows, newest first, plus the filter-wide
   * total from a `count(*) OVER ()` in the same query. Same rows as
   * `listPaginated` but reachable in one call instead of an offset loop, for
   * "everything since X" jobs that fold the rows rather than display a page.
   */
  listWindow(
    workspaceId: string,
    filter: ArtifactWindowPage,
  ): ResultAsync<Paged<ArtifactListRow>, Error> {
    const conds = artifactWindowFilters(workspaceId, filter);
    const at = timeExpr(filter.timeField);
    return tryAsync(
      this.db
        .select({
          id: artifacts.id,
          type: artifacts.type,
          title: artifacts.title,
          createdAt: artifacts.createdAt,
          occurredAt: artifacts.occurredAt,
          total: sql<number>`(count(*) OVER ())::int`,
        })
        .from(artifacts)
        .where(and(...conds))
        // Newest first on whichever axis the window is about, so a
        // truncated event-time window keeps the most recent events.
        .orderBy(sql`${at} DESC`)
        .limit(filter.limit)
        .then((rows) => ({
          items: rows.map(({ total: _total, ...row }) => row),
          total: rows[0]?.total ?? 0,
        })),
    );
  }

  /**
   * Repos cloned into this workspace, each with its artifact count — the
   * grouping facet for the artifacts list. Derived from the
   * `{source:git, repo}` metadata the git expander writes per file.
   */
  listRepoGroups(workspaceId: string): ResultAsync<RepoGroup[], Error> {
    return tryAsync(
      this.db
        .select({ repo: repoExpr, count: count() })
        .from(artifacts)
        .where(and(eq(artifacts.workspaceId, workspaceId), isGitSourced))
        .groupBy(repoExpr)
        .orderBy(desc(count()))
        .then((rows) =>
          rows.flatMap((r) =>
            r.repo ? [{ repo: r.repo, count: r.count }] : [],
          ),
        ),
    );
  }

  /**
   * Flat artifact rows (id/title/type + repo/path metadata) for the tree
   * view to nest client-side. Optionally scoped to one repo. Bounded by
   * TREE_LIMIT.
   */
  listTree(
    workspaceId: string,
    filter: ArtifactTreeFilter = {},
  ): ResultAsync<ArtifactTreeItem[], Error> {
    const conds = [eq(artifacts.workspaceId, workspaceId)];
    if (filter.repo) conds.push(sql`${repoExpr} = ${filter.repo}`);
    const pathExpr = sql<string | null>`${artifacts.metadata} ->> 'path'`;
    return tryAsync(
      this.db
        .select({
          id: artifacts.id,
          title: artifacts.title,
          type: artifacts.type,
          repo: repoExpr,
          path: pathExpr,
        })
        .from(artifacts)
        .where(and(...conds))
        .orderBy(repoExpr, pathExpr, artifacts.title)
        .limit(TREE_LIMIT),
    );
  }

  /** Delete every artifact cloned from `repo` in this workspace; returns count. */
  deleteByRepo(workspaceId: string, repo: string): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .delete(artifacts)
        .where(
          and(
            eq(artifacts.workspaceId, workspaceId),
            isGitSourced,
            sql`${repoExpr} = ${repo}`,
          ),
        )
        .returning({ id: artifacts.id })
        .then((deleted) => deleted.length),
    );
  }

  /**
   * Delete a single artifact by id, then sweep entities orphaned by the
   * cascade (issue #26 cleanup). Deleting the artifact row cascades its
   * chunks → embeddings + evidence via FKs; entities are workspace-scoped
   * so any left with zero remaining evidence are removed here (relations
   * cascade off the entity delete). Returns whether the artifact existed
   * and how many entities were swept.
   */
  deleteByIdWithOrphanSweep(
    workspaceId: string,
    artifactId: string,
  ): ResultAsync<{ deleted: boolean; orphanEntities: number }, Error> {
    const db = this.db;
    return tryAsync(
      (async () => {
        const removed = await db
          .delete(artifacts)
          .where(
            and(
              eq(artifacts.workspaceId, workspaceId),
              eq(artifacts.id, artifactId),
            ),
          )
          .returning({ id: artifacts.id });
        if (removed.length === 0) {
          return { deleted: false, orphanEntities: 0 };
        }
        const orphans = await db
          .delete(entities)
          .where(
            and(
              eq(entities.workspaceId, workspaceId),
              sql`NOT EXISTS (
                SELECT 1 FROM ${evidence} ev
                WHERE ev.entity_id = ${entities.id}
                  AND ev.workspace_id = ${workspaceId}
              )`,
            ),
          )
          .returning({ id: entities.id });
        return { deleted: true, orphanEntities: orphans.length };
      })(),
    );
  }

  /**
   * Polled on every in-flight ingestion/extraction tick, so each stat is a
   * single count query that joins chunks on `(workspaceId, artifactId)` —
   * no chunk-id round-trip, no unbounded `IN (...)` lists.
   */
  stats(
    workspaceId: string,
    artifactId: string,
  ): ResultAsync<ArtifactStats, Error> {
    const db = this.db;
    const chunkScope = and(
      eq(chunks.workspaceId, workspaceId),
      eq(chunks.artifactId, artifactId),
    );
    return tryAsync(
      Promise.all([
        db
          .select({ n: count() })
          .from(chunks)
          .where(chunkScope)
          .then(firstCount),
        db
          .select({ n: count() })
          .from(embeddings)
          .innerJoin(chunks, eq(embeddings.chunkId, chunks.id))
          .where(and(eq(embeddings.workspaceId, workspaceId), chunkScope))
          .then(firstCount),
        db
          .select({ n: countDistinct(evidence.entityId) })
          .from(evidence)
          .innerJoin(chunks, eq(evidence.chunkId, chunks.id))
          .where(
            and(
              eq(evidence.workspaceId, workspaceId),
              chunkScope,
              isNotNull(evidence.entityId),
            ),
          )
          .then(firstCount),
        db
          .select({ n: countDistinct(evidence.relationId) })
          .from(evidence)
          .innerJoin(chunks, eq(evidence.chunkId, chunks.id))
          .where(
            and(
              eq(evidence.workspaceId, workspaceId),
              chunkScope,
              isNotNull(evidence.relationId),
            ),
          )
          .then(firstCount),
      ]).then(([chunkCount, embeddingCount, entityCount, relationCount]) => ({
        chunkCount,
        embeddingCount,
        entityCount,
        relationCount,
      })),
    );
  }

  /**
   * Approximate on-disk payload for everything scoped to this artifact:
   * artifact body, chunks, embeddings, evidence, and graph rows linked via
   * that evidence. Shared entities/relations are counted at full row size
   * when referenced — fine for a per-artifact footprint estimate.
   */
  storageBytes(
    workspaceId: string,
    artifactId: string,
  ): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .execute(
          sql`
            SELECT COALESCE(SUM(bytes), 0)::bigint AS storage_bytes
            FROM (
              SELECT (
                octet_length(${artifacts.content}) +
                octet_length(${artifacts.title}) +
                octet_length(${artifacts.metadata}::text)
              ) AS bytes
              FROM ${artifacts}
              WHERE ${artifacts.workspaceId} = ${workspaceId}
                AND ${artifacts.id} = ${artifactId}

              UNION ALL

              SELECT (
                octet_length(${chunks.content}) +
                octet_length(${chunks.metadata}::text)
              ) AS bytes
              FROM ${chunks}
              WHERE ${chunks.workspaceId} = ${workspaceId}
                AND ${chunks.artifactId} = ${artifactId}

              UNION ALL

              SELECT (
                pg_column_size(${embeddings.vector}) +
                octet_length(${embeddings.model})
              ) AS bytes
              FROM ${embeddings}
              INNER JOIN ${chunks} ON ${embeddings.chunkId} = ${chunks.id}
              WHERE ${embeddings.workspaceId} = ${workspaceId}
                AND ${chunks.artifactId} = ${artifactId}

              UNION ALL

              SELECT octet_length(${evidence.metadata}::text) AS bytes
              FROM ${evidence}
              INNER JOIN ${chunks} ON ${evidence.chunkId} = ${chunks.id}
              WHERE ${evidence.workspaceId} = ${workspaceId}
                AND ${chunks.artifactId} = ${artifactId}

              UNION ALL

              SELECT (
                octet_length(${entities.name}) +
                octet_length(${entities.type}) +
                octet_length(${entities.metadata}::text) +
                octet_length(${entities.aliases}::text) +
                COALESCE(pg_column_size(${entities.embedding}), 0)
              ) AS bytes
              FROM ${entities}
              WHERE ${entities.id} IN (
                SELECT DISTINCT ${evidence.entityId}
                FROM ${evidence}
                INNER JOIN ${chunks} ON ${evidence.chunkId} = ${chunks.id}
                WHERE ${evidence.workspaceId} = ${workspaceId}
                  AND ${chunks.artifactId} = ${artifactId}
                  AND ${evidence.entityId} IS NOT NULL
              )

              UNION ALL

              SELECT (
                octet_length(${relations.type}) +
                octet_length(${relations.metadata}::text)
              ) AS bytes
              FROM ${relations}
              WHERE ${relations.id} IN (
                SELECT DISTINCT ${evidence.relationId}
                FROM ${evidence}
                INNER JOIN ${chunks} ON ${evidence.chunkId} = ${chunks.id}
                WHERE ${evidence.workspaceId} = ${workspaceId}
                  AND ${chunks.artifactId} = ${artifactId}
                  AND ${evidence.relationId} IS NOT NULL
              )
            ) AS parts
          `,
        )
        .then((rows) => {
          const row = rows[0] as { storage_bytes?: unknown } | undefined;
          return Number(row?.storage_bytes ?? 0);
        }),
    );
  }

  /**
   * Batched form of {@link storageBytes} for list pages: one query for the
   * whole page, keyed by artifact id, instead of one query per row. Same
   * accounting as the single-artifact version, grouped instead of filtered
   * to one id.
   */
  storageBytesByArtifactIds(
    workspaceId: string,
    artifactIds: string[],
  ): ResultAsync<Map<string, number>, Error> {
    return artifactIds.length === 0
      ? okAsync(new Map())
      : tryAsync(
          this.db
            .execute(
              sql`
            SELECT artifact_id, COALESCE(SUM(bytes), 0)::bigint AS storage_bytes
            FROM (
              SELECT ${artifacts.id} AS artifact_id, (
                octet_length(${artifacts.content}) +
                octet_length(${artifacts.title}) +
                octet_length(${artifacts.metadata}::text)
              ) AS bytes
              FROM ${artifacts}
              WHERE ${artifacts.workspaceId} = ${workspaceId}
                AND ${inArray(artifacts.id, artifactIds)}

              UNION ALL

              SELECT ${chunks.artifactId} AS artifact_id, (
                octet_length(${chunks.content}) +
                octet_length(${chunks.metadata}::text)
              ) AS bytes
              FROM ${chunks}
              WHERE ${chunks.workspaceId} = ${workspaceId}
                AND ${inArray(chunks.artifactId, artifactIds)}

              UNION ALL

              SELECT ${chunks.artifactId} AS artifact_id, (
                pg_column_size(${embeddings.vector}) +
                octet_length(${embeddings.model})
              ) AS bytes
              FROM ${embeddings}
              INNER JOIN ${chunks} ON ${embeddings.chunkId} = ${chunks.id}
              WHERE ${embeddings.workspaceId} = ${workspaceId}
                AND ${inArray(chunks.artifactId, artifactIds)}

              UNION ALL

              SELECT ${chunks.artifactId} AS artifact_id,
                octet_length(${evidence.metadata}::text) AS bytes
              FROM ${evidence}
              INNER JOIN ${chunks} ON ${evidence.chunkId} = ${chunks.id}
              WHERE ${evidence.workspaceId} = ${workspaceId}
                AND ${inArray(chunks.artifactId, artifactIds)}

              UNION ALL

              SELECT ev.artifact_id, (
                octet_length(${entities.name}) +
                octet_length(${entities.type}) +
                octet_length(${entities.metadata}::text) +
                octet_length(${entities.aliases}::text) +
                COALESCE(pg_column_size(${entities.embedding}), 0)
              ) AS bytes
              FROM ${entities}
              INNER JOIN (
                SELECT DISTINCT ${chunks.artifactId} AS artifact_id,
                  ${evidence.entityId} AS entity_id
                FROM ${evidence}
                INNER JOIN ${chunks} ON ${evidence.chunkId} = ${chunks.id}
                WHERE ${evidence.workspaceId} = ${workspaceId}
                  AND ${inArray(chunks.artifactId, artifactIds)}
                  AND ${evidence.entityId} IS NOT NULL
              ) AS ev ON ev.entity_id = ${entities.id}

              UNION ALL

              SELECT ev2.artifact_id, (
                octet_length(${relations.type}) +
                octet_length(${relations.metadata}::text)
              ) AS bytes
              FROM ${relations}
              INNER JOIN (
                SELECT DISTINCT ${chunks.artifactId} AS artifact_id,
                  ${evidence.relationId} AS relation_id
                FROM ${evidence}
                INNER JOIN ${chunks} ON ${evidence.chunkId} = ${chunks.id}
                WHERE ${evidence.workspaceId} = ${workspaceId}
                  AND ${inArray(chunks.artifactId, artifactIds)}
                  AND ${evidence.relationId} IS NOT NULL
              ) AS ev2 ON ev2.relation_id = ${relations.id}
            ) AS parts
            GROUP BY artifact_id
          `,
            )
            .then(
              (rows) =>
                new Map(
                  (
                    rows as Array<{
                      artifact_id: string;
                      storage_bytes: unknown;
                    }>
                  ).map((row) => [
                    row.artifact_id,
                    Number(row.storage_bytes ?? 0),
                  ]),
                ),
            ),
        );
  }
}
