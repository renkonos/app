import { V } from "@authaz/vorpal-ts/fn";
import { okAsync, type ResultAsync } from "@onrails/result";
import {
  type Entity,
  EntitySchema,
  toBatches,
  tryAsync,
  trySync,
} from "@renkonos/core";
import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  type Db,
  HNSW_EF_SEARCH,
  type Paged,
  parseRowOrNull,
  parseRows,
  Repository,
  type Tx,
  withValidated,
} from "../repo-kit";
import { entities, evidence, relations } from "../schema";
import { orJoinQuery } from "./lexical-query";

/**
 * Entity row paired with its cosine distance to a query vector. Used by
 * the resolution service to surface semantic merge candidates that the
 * string-only heuristics miss.
 */
export type EntitySimilar = Entity & { distance: number };
type SearchSimilarOptions = {
  excludeId?: string;
  maxDistance?: number;
  limit?: number;
};
type SimilarPair = { aId: string; bId: string; distance: number };
type FindSimilarPairsOptions = { maxDistance?: number; limit?: number };
type SimilarPairRow = {
  a_id: string;
  b_id: string;
  distance: number;
};
type ListForProfileOptions = { limit?: number };

/**
 * Per-entity HNSW probe depth for {@link EntityRepository.findSimilarPairs}.
 * Bounds work to O(n·k) instead of all-pairs; 16 is enough for small
 * workspaces to still see every neighbor while keeping large ones cheap.
 */
const SIMILAR_PAIR_NEIGHBORS = 16;

/**
 * `hnsw.ef_search` for that probe. It runs once per entity, so it stays far
 * below {@link HNSW_EF_SEARCH}: at 3,832 entities 32 takes 1.6 s, 1000 takes
 * 71 s, and both find the same 200 closest pairs.
 */
const SIMILAR_PAIR_EF_SEARCH = 32;

/**
 * Every entity column the domain `Entity` carries. Read paths select these
 * explicitly so the wide `embedding` vector(1024) (and the generated
 * `name_tsv`) are never shipped or parsed just for EntitySchema to strip.
 */
const entityColumns = {
  id: entities.id,
  workspaceId: entities.workspaceId,
  name: entities.name,
  type: entities.type,
  aliases: entities.aliases,
  metadata: entities.metadata,
  createdAt: entities.createdAt,
  updatedAt: entities.updatedAt,
};

type EntityRow = Pick<typeof entities.$inferSelect, keyof typeof entityColumns>;
type UpsertedEntityRow = EntityRow & { hasEmbedding: boolean };
type UpsertedEntity = { entity: Entity; hasEmbedding: boolean };

const rowToEntity = (row: EntityRow): Entity => EntitySchema.parse(row);

const first = <T>(rows: T[]): T | undefined => rows[0];

const toUpserted = (row: UpsertedEntityRow): UpsertedEntity => ({
  entity: rowToEntity(row),
  hasEmbedding: row.hasEmbedding,
});

/** A redirected source relation and the relation it collapses into. */
type MergePlanRow = { id: string; survivor_id: string };

const isCollapsed = (row: MergePlanRow): boolean => row.id !== row.survivor_id;

/**
 * Where each of the source's relations lands once its source endpoint is
 * rewritten to the target. Relations sharing a redirected (from, to, type)
 * key collapse onto one survivor: a pre-existing relation with that key
 * wins, else one of the redirected relations is kept and moved; ties break
 * believed-before-retracted, then lowest id. Like the per-relation loop this
 * replaced, the key match ignores `invalidated_at`. Self-loops must already
 * be gone.
 */
const mergePlanQuery = (
  sourceId: string,
  targetId: string,
  workspaceId: string,
) => sql`
  WITH moved AS (
    SELECT r.id, r.type, r.invalidated_at,
      CASE WHEN r.from_id = ${sourceId}::uuid THEN ${targetId}::uuid ELSE r.from_id END AS nf,
      CASE WHEN r.to_id = ${sourceId}::uuid THEN ${targetId}::uuid ELSE r.to_id END AS nt
    FROM relations r
    WHERE r.workspace_id = ${workspaceId}
      AND (r.from_id = ${sourceId}::uuid OR r.to_id = ${sourceId}::uuid)
  ),
  members AS (
    SELECT r.id, r.from_id AS nf, r.to_id AS nt, r.type, r.invalidated_at, 0 AS origin
    FROM relations r
    WHERE r.workspace_id = ${workspaceId}
      AND r.from_id <> ${sourceId}::uuid AND r.to_id <> ${sourceId}::uuid
      AND (r.from_id, r.to_id, r.type) IN (SELECT nf, nt, type FROM moved)
    UNION ALL
    SELECT id, nf, nt, type, invalidated_at, 1 AS origin FROM moved
  ),
  survivors AS (
    SELECT DISTINCT ON (nf, nt, type) nf, nt, type, id AS survivor_id
    FROM members
    ORDER BY nf, nt, type, origin, invalidated_at IS NOT NULL, id
  )
  SELECT m.id, s.survivor_id
  FROM moved m JOIN survivors s USING (nf, nt, type)
`;

/** Collapsed relations per statement: 2 params each, under Postgres's 65535 cap. */
const MERGE_COLLAPSE_BATCH = 10_000;

/**
 * Set-based relation redirect for a merge: a constant number of statements
 * regardless of the source's degree (was 2–4 round trips per relation
 * inside the locking transaction).
 *  1. Drop relations that become self-loops (source↔source, source↔target);
 *     their evidence cascades.
 *  2. Plan survivors once ({@link mergePlanQuery}), materialised client-side
 *     so the later statements all act on the same decision.
 *  3. Re-point collapsed relations' evidence at their survivor, then delete
 *     the collapsed relations.
 *  4. Rewrite the source endpoint on the remaining (surviving) relations.
 */
async function redirectMergedRelations(
  tx: Tx,
  sourceId: string,
  targetId: string,
  workspaceId: string,
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM relations
    WHERE workspace_id = ${workspaceId}
      AND ((from_id = ${sourceId}::uuid AND to_id IN (${sourceId}::uuid, ${targetId}::uuid))
        OR (to_id = ${sourceId}::uuid AND from_id IN (${sourceId}::uuid, ${targetId}::uuid)))
  `);
  const plan = (await tx.execute(
    mergePlanQuery(sourceId, targetId, workspaceId),
  )) as unknown as MergePlanRow[];
  // Batched: one statement's bind params cap at 65535, and a hub merge can
  // collapse tens of thousands of relations.
  for (const collapsed of toBatches(
    plan.filter(isCollapsed),
    MERGE_COLLAPSE_BATCH,
  )) {
    const pairs = sql.join(
      collapsed.map((p) => sql`(${p.id}::uuid, ${p.survivor_id}::uuid)`),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE evidence e SET relation_id = m.survivor_id
      FROM (VALUES ${pairs}) AS m(id, survivor_id)
      WHERE e.relation_id = m.id AND e.workspace_id = ${workspaceId}
    `);
    await tx.delete(relations).where(
      and(
        eq(relations.workspaceId, workspaceId),
        inArray(
          relations.id,
          collapsed.map((p) => p.id),
        ),
      ),
    );
  }
  await tx.execute(sql`
    UPDATE relations SET
      from_id = CASE WHEN from_id = ${sourceId}::uuid THEN ${targetId}::uuid ELSE from_id END,
      to_id = CASE WHEN to_id = ${sourceId}::uuid THEN ${targetId}::uuid ELSE to_id END,
      updated_at = now()
    WHERE workspace_id = ${workspaceId}
      AND (from_id = ${sourceId}::uuid OR to_id = ${sourceId}::uuid)
  `);
}

async function mergeEntitiesInTx(
  tx: Tx,
  sourceId: string,
  targetId: string,
  workspaceId: string,
): Promise<void> {
  // Lock both endpoint rows up front, lowest uuid first. Two purposes:
  //  1. A concurrent extraction upserting the source entity (or FK-inserting
  //     evidence/relations against it) blocks on this lock until the merge
  //     commits. It then re-evaluates against the deleted source row: the
  //     entity ON CONFLICT upsert takes the *insert* path (re-creates the
  //     row under the same natural key) rather than silently having its
  //     evidence cascade-deleted with the source. Without the lock, the
  //     merge reads no evidence, the extraction commits evidence against the
  //     source, and the source delete cascades that evidence away.
  //  2. Deterministic lock order (ORDER BY id) means two opposing merges
  //     (A→B and B→A) queue on the same first row instead of deadlocking;
  //     the loser finds its source already deleted and fails cleanly below.
  const locked = await tx
    .select({ id: entities.id, name: entities.name, aliases: entities.aliases })
    .from(entities)
    .where(
      and(
        eq(entities.workspaceId, workspaceId),
        inArray(entities.id, [sourceId, targetId]),
      ),
    )
    .orderBy(entities.id)
    .for("update");
  const source = locked.find((row) => row.id === sourceId);
  const target = locked.find((row) => row.id === targetId);
  if (!source || !target) {
    throw new Error("One or both entities not found in this profile");
  }
  await redirectMergedRelations(tx, sourceId, targetId, workspaceId);
  await tx
    .update(evidence)
    .set({ entityId: targetId })
    .where(
      and(
        eq(evidence.entityId, sourceId),
        eq(evidence.workspaceId, workspaceId),
      ),
    );
  const newAliases = V.distinct([
    ...target.aliases,
    source.name,
    ...source.aliases,
  ]);
  await tx
    .update(entities)
    .set({ aliases: newAliases, updatedAt: new Date() })
    .where(
      and(eq(entities.id, targetId), eq(entities.workspaceId, workspaceId)),
    );
  await tx
    .delete(entities)
    .where(
      and(eq(entities.id, sourceId), eq(entities.workspaceId, workspaceId)),
    );
}

/**
 * Insert-or-update against the (workspace_id, lower(name)) natural key, returning
 * the canonical row plus whether it already has an embedding vector
 * (callers queue embedding-less rows for a post-commit embed pass).
 *
 * Accepts the root Db or a Tx so graph extraction can run it inside its
 * per-chunk transaction — the conflict target and SET clause live here,
 * next to the schema, in exactly one place.
 *
 * The conflict target is the *natural key*, not the surrogate id, which
 * closes the read-then-upsert race: two parallel extractions of the same
 * name collide on (workspace_id, lower(name)) and RETURNING gives both the
 * canonical row id. It's the case-folded expression index, so "Anthropic"
 * and "anthropic" resolve to one row; `name` is intentionally NOT in the
 * SET clause, so the first writer's display casing is kept on conflict.
 * `aliases` is likewise excluded: aliases are owned by
 * ResolutionService.mergeEntities, not the extractor.
 *
 * Throws on an empty RETURNING (impossible for DO UPDATE in Postgres) —
 * inside a transaction the throw aborts it; non-tx callers wrap in
 * tryAsync.
 */
export async function upsertEntityRow(
  db: Db | Tx,
  validated: Entity,
): Promise<UpsertedEntity> {
  // Raw SQL because the conflict target is the (workspace_id, lower(name))
  // *expression* index, which drizzle's typed `onConflictDoUpdate` can't
  // express (its `target` only accepts plain columns). `name` is absent from
  // the SET clause, so the first writer's display casing survives a
  // case-variant upsert. The RETURNING aliases snake_case back to the Entity
  // field names so `rowToEntity` parses it directly.
  const rows = (await db.execute(sql`
    INSERT INTO entities (id, workspace_id, name, type, aliases, metadata)
    VALUES (
      ${validated.id}, ${validated.workspaceId}, ${validated.name}, ${validated.type},
      ${JSON.stringify(validated.aliases)}::jsonb, ${JSON.stringify(validated.metadata)}::jsonb
    )
    ON CONFLICT (workspace_id, lower(name)) DO UPDATE SET
      -- "Unknown"/{} are extraction placeholders (see extraction-persist.ts)
      -- for entities only seen as relation endpoints — don't let a later
      -- placeholder upsert clobber a real type/metadata already on file.
      type = CASE WHEN excluded.type = 'Unknown' THEN entities.type ELSE excluded.type END,
      metadata = CASE WHEN excluded.metadata = '{}'::jsonb THEN entities.metadata ELSE excluded.metadata END,
      updated_at = now()
    RETURNING
      id, workspace_id AS "workspaceId", name, type, aliases, metadata,
      created_at AS "createdAt", updated_at AS "updatedAt",
      embedding IS NOT NULL AS "hasEmbedding"
  `)) as unknown as UpsertedEntityRow[];

  const row = rows[0];
  if (!row) {
    throw new Error(
      "entity upsert: no row returned from ON CONFLICT DO UPDATE",
    );
  }
  return toUpserted(row);
}

/**
 * Batched {@link upsertEntityRow}: one multi-row INSERT with the same
 * (workspace_id, lower(name)) target and CASE SETs. Callers MUST dedupe by
 * lower(name) first — two VALUES rows on one conflict target abort the
 * statement with "cannot affect row a second time". RETURNING order is not
 * guaranteed to match VALUES, so callers key results by lower(name), not index.
 *
 * Rows are sorted by the conflict key before insert: Postgres takes row
 * locks in VALUES order, so concurrent upserts touching overlapping
 * entities in different orders can deadlock (40P01) — observed under
 * batch-ingestion fan-out (issue #200). Sorting makes every statement
 * acquire locks in the same order.
 */
export async function upsertEntityRows(
  db: Db | Tx,
  validated: Entity[],
): Promise<UpsertedEntity[]> {
  if (validated.length === 0) return [];
  // Code-unit compare, not localeCompare — lock order must not depend on ICU.
  const upsertLockKey = (e: Entity) =>
    `${e.workspaceId} ${e.name.toLowerCase()}`;
  const sorted = [...validated].sort((a, b) => {
    const ka = upsertLockKey(a);
    const kb = upsertLockKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const values = sql.join(
    sorted.map(
      (v) =>
        sql`(${v.id}, ${v.workspaceId}, ${v.name}, ${v.type}, ${JSON.stringify(v.aliases)}::jsonb, ${JSON.stringify(v.metadata)}::jsonb)`,
    ),
    sql`, `,
  );
  const rows = (await db.execute(sql`
    INSERT INTO entities (id, workspace_id, name, type, aliases, metadata)
    VALUES ${values}
    ON CONFLICT (workspace_id, lower(name)) DO UPDATE SET
      type = CASE WHEN excluded.type = 'Unknown' THEN entities.type ELSE excluded.type END,
      metadata = CASE WHEN excluded.metadata = '{}'::jsonb THEN entities.metadata ELSE excluded.metadata END,
      updated_at = now()
    RETURNING
      id, workspace_id AS "workspaceId", name, type, aliases, metadata,
      created_at AS "createdAt", updated_at AS "updatedAt",
      embedding IS NOT NULL AS "hasEmbedding"
  `)) as unknown as UpsertedEntityRow[];

  return rows.map(toUpserted);
}

export class EntityRepository extends Repository {
  /** Entity rows matching `where`, without the embedding vector. */
  private selectEntities(where: SQL | undefined) {
    return this.db.select(entityColumns).from(entities).where(where);
  }

  /** See {@link upsertEntityRow} for the conflict semantics. */
  upsert(entity: Entity): ResultAsync<Entity, Error> {
    return withValidated(
      () => EntitySchema.parse(entity),
      (validated) =>
        tryAsync(upsertEntityRow(this.db, validated)).map((r) => r.entity),
    );
  }

  /**
   * Persists or refreshes an entity's embedding vector. Separate from
   * `upsert` because the LLM call sits outside the extraction
   * transaction — extraction shouldn't be blocked on embedding-model
   * latency, and a failed embed shouldn't roll back the entity row.
   *
   * Best-effort: the column is nullable, and the resolution service
   * tolerates missing embeddings (just falls back to string heuristics
   * for that entity).
   */
  updateEmbedding(
    entityId: string,
    workspaceId: string,
    embedding: number[],
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(entities)
        .set({ embedding, updatedAt: new Date() })
        .where(
          and(eq(entities.id, entityId), eq(entities.workspaceId, workspaceId)),
        )
        .then(() => undefined),
    );
  }

  /** Replace an entity's metadata jsonb. */
  updateMetadata(
    entityId: string,
    workspaceId: string,
    metadata: Record<string, unknown>,
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(entities)
        .set({ metadata, updatedAt: new Date() })
        .where(
          and(eq(entities.id, entityId), eq(entities.workspaceId, workspaceId)),
        )
        .then(() => undefined),
    );
  }

  /**
   * Returns entities semantically nearest to the given vector, excluding
   * the entity at `excludeId` (so callers asking "find merge candidates
   * for X" don't get X itself back). Filters out rows whose distance is
   * above `maxDistance`. Backed by the HNSW cosine index on
   * entities.embedding.
   *
   * `maxDistance` is in cosine-distance space: 0.0 = identical, 1.0 =
   * orthogonal. A reasonable threshold for "likely the same entity"
   * sits around 0.15–0.25 depending on embedder quality. The default
   * here is conservative; tune at the call site.
   */
  searchSimilar(
    vector: number[],
    workspaceId: string,
    options: SearchSimilarOptions = {},
  ): ResultAsync<EntitySimilar[], Error> {
    const limit = options.limit ?? 10;
    const maxDistance = options.maxDistance ?? 0.25;
    const exclude = options.excludeId;
    const vectorLiteral = JSON.stringify(vector);

    // ef_search must be set in the same transaction as the query.
    return tryAsync(
      this.db.transaction(async (tx) => {
        await tx.execute(
          sql.raw(`SET LOCAL hnsw.ef_search = ${HNSW_EF_SEARCH}`),
        );
        return tx
          .select({
            row: entityColumns,
            distance: sql<number>`${entities.embedding} <=> ${vectorLiteral}::vector`,
          })
          .from(entities)
          .where(
            and(
              eq(entities.workspaceId, workspaceId),
              sql`${entities.embedding} IS NOT NULL`,
              exclude ? ne(entities.id, exclude) : undefined,
              sql`${entities.embedding} <=> ${vectorLiteral}::vector <= ${maxDistance}`,
            ),
          )
          .orderBy(sql`${entities.embedding} <=> ${vectorLiteral}::vector ASC`)
          .limit(limit);
      }),
    ).andThen((rows) =>
      trySync((): EntitySimilar[] =>
        rows.map((r) => ({
          ...rowToEntity(r.row),
          distance: Number(r.distance),
        })),
      ),
    );
  }

  /**
   * Finds unordered near-neighbor entity pairs in a workspace, sorted by
   * cosine distance ascending and capped at `limit`.
   *
   * Uses a per-entity HNSW kNN (`CROSS JOIN LATERAL … ORDER BY embedding
   * <=> … LIMIT k`) rather than an all-pairs self-join — the latter ignores
   * `idx_entities_embedding_hnsw` and is O(n²) in the workspace size. Pairs
   * are approximate (each entity contributes its top-k neighbors), then
   * deduped as unordered `(LEAST, GREATEST)` and filtered by `maxDistance`.
   */
  findSimilarPairs(
    workspaceId: string,
    options: FindSimilarPairsOptions = {},
  ): ResultAsync<SimilarPair[], Error> {
    const maxDistance = options.maxDistance ?? 0.25;
    const limit = options.limit ?? 200;
    // Literals so the planner can bind HNSW; params here often fall back
    // to a sequential scan of `b`.
    const k = SIMILAR_PAIR_NEIGHBORS;

    return tryAsync(
      this.db.transaction(async (tx) => {
        await tx.execute(
          sql.raw(`SET LOCAL hnsw.ef_search = ${SIMILAR_PAIR_EF_SEARCH}`),
        );
        return tx.execute(sql`
          SELECT a_id, b_id, distance FROM (
            SELECT DISTINCT ON (a_id, b_id) a_id, b_id, distance FROM (
              SELECT LEAST(a.id, n.id) AS a_id,
                     GREATEST(a.id, n.id) AS b_id,
                     n.distance
              FROM entities a
              CROSS JOIN LATERAL (
                SELECT b.id,
                       (a.embedding <=> b.embedding)::float8 AS distance
                FROM entities b
                WHERE b.workspace_id = a.workspace_id
                  AND b.id <> a.id
                  AND b.embedding IS NOT NULL
                ORDER BY b.embedding <=> a.embedding
                LIMIT ${sql.raw(String(k))}
              ) n
              WHERE a.workspace_id = ${workspaceId}
                AND a.embedding IS NOT NULL
                AND n.distance <= ${maxDistance}
            ) p
            ORDER BY a_id, b_id, distance
          ) d
          ORDER BY distance ASC
          LIMIT ${limit}
        `);
      }),
    ).map((rows) =>
      // Drizzle's raw `sql` template returns `Record<string, unknown>[]`; the
      // SELECT shape is fully owned by the literal above so the cast is the
      // boundary between the raw row type and the typed row shape.
      (rows as unknown as SimilarPairRow[]).map((r) => ({
        aId: r.a_id,
        bId: r.b_id,
        distance: Number(r.distance),
      })),
    );
  }

  findById(id: string, workspaceId: string): ResultAsync<Entity | null, Error> {
    return tryAsync(
      this.selectEntities(
        and(eq(entities.id, id), eq(entities.workspaceId, workspaceId)),
      )
        .limit(1)
        .then(first),
    ).andThen(parseRowOrNull(rowToEntity));
  }

  findMany(ids: string[], workspaceId: string): ResultAsync<Entity[], Error> {
    return ids.length === 0
      ? okAsync([])
      : tryAsync(
          this.selectEntities(
            and(
              eq(entities.workspaceId, workspaceId),
              inArray(entities.id, ids),
            ),
          ),
        ).andThen(parseRows(rowToEntity));
  }

  /**
   * Lists all entities in a profile. Intended for offline/batch work like
   * resolution suggestions where the full set is needed; callers operating
   * on millions of entities should page or sample explicitly.
   */
  listForWorkspace(
    workspaceId: string,
    opts: ListForProfileOptions = {},
  ): ResultAsync<Entity[], Error> {
    const query = this.selectEntities(eq(entities.workspaceId, workspaceId));
    return tryAsync(opts.limit ? query.limit(opts.limit) : query).andThen(
      parseRows(rowToEntity),
    );
  }

  /**
   * Finds entities whose aliases array contains the given alias.
   * Uses jsonb containment (@>), backed by the GIN index on entities.aliases.
   */
  findByAlias(
    alias: string,
    workspaceId: string,
  ): ResultAsync<Entity[], Error> {
    return tryAsync(
      this.selectEntities(
        and(
          eq(entities.workspaceId, workspaceId),
          sql`${entities.aliases} @> ${JSON.stringify([alias])}::jsonb`,
        ),
      ),
    ).andThen(parseRows(rowToEntity));
  }

  /**
   * Finds an entity by name or one of its aliases.
   */
  findByName(
    name: string,
    workspaceId: string,
  ): ResultAsync<Entity | null, Error> {
    return tryAsync(
      this.selectEntities(
        and(
          eq(entities.workspaceId, workspaceId),
          or(
            eq(entities.name, name),
            sql`${entities.aliases} @> ${JSON.stringify([name])}::jsonb`,
          ),
        ),
      )
        .limit(1)
        .then(first),
    ).andThen(parseRowOrNull(rowToEntity));
  }

  /**
   * Lexical entity match for the graph-expanded search branch: returns
   * entities whose name shares a lexeme with the query, via the same
   * `websearch_to_tsquery` full-text match {@link ChunkRepository} uses for
   * chunk/artifact lexical search — stopword removal and stemming come from
   * Postgres's English config rather than a hand-maintained list. Unioned at
   * search time with embedding-similarity seeds
   * ({@link EntityRepository.searchSimilar}) so synonyms and abbreviations
   * still seed the graph walk when no lexeme matches.
   *
   * Previously a per-token `LIKE '%token%'` substring match: any token >= 3
   * chars (including ordinary words like "was"/"who") matched as a substring
   * of unrelated entity names, so the graph branch returned seeds for
   * essentially every query — the HotPotQA per-arm eval showed 50/50
   * questions with non-empty graph candidates but only 7/50 with a relevant
   * hit, i.e. high-recall noise rather than no signal.
   *
   * The FTS swap traded that for the opposite failure: `websearch_to_tsquery`
   * ANDs bare words, so it needs every content word of a multi-hop question
   * to appear in one short entity name — the same eval showed only ~7/50
   * questions producing any seed at all. `query` is rewritten with
   * {@link orJoinQuery} before reaching here so a single shared lexeme is
   * enough to seed, which is still a whole-word/stemmed match (not a
   * substring), so it shouldn't reintroduce the old noise.
   */
  findByNameSearch(
    query: string,
    workspaceId: string,
    limit = 10,
  ): ResultAsync<Entity[], Error> {
    return tryAsync(
      this.selectEntities(
        and(
          eq(entities.workspaceId, workspaceId),
          sql`${entities.nameTsv} @@ websearch_to_tsquery('english', ${orJoinQuery(query)})`,
        ),
      ).limit(limit),
    ).andThen(parseRows(rowToEntity));
  }

  /**
   * Merges a source entity into a target entity.
   * Redirects all relations and evidence, consolidates aliases, and deletes the source.
   */
  mergeEntities(
    sourceId: string,
    targetId: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db.transaction((tx) =>
        mergeEntitiesInTx(tx, sourceId, targetId, workspaceId),
      ),
    );
  }

  /**
   * Deletes entities in a workspace that have no remaining evidence rows
   * (`NOT EXISTS` against `evidence.entity_id`). Returns the count removed.
   *
   * Entities are workspace-scoped, not artifact-linked, so replacing or
   * deleting an artifact's chunks cascades away its evidence but leaves the
   * entities behind. This is the cleanup pass for those: an entity that no
   * artifact attests to anymore is an orphan. Relations touching a deleted
   * entity cascade off the entity delete (FK `ON DELETE cascade`), so a
   * relation never outlives both its endpoints' evidence.
   */
  deleteOrphans(workspaceId: string): ResultAsync<number, Error> {
    return tryAsync(
      this.db.execute(sql`
        DELETE FROM entities AS e
        WHERE e.workspace_id = ${workspaceId}
          AND NOT EXISTS (
            SELECT 1 FROM evidence ev
            WHERE ev.entity_id = e.id
              AND ev.workspace_id = ${workspaceId}
          )
        RETURNING e.id
      `),
    ).map((rows) => (rows as unknown as { id: string }[]).length);
  }

  /**
   * Delete a single entity by id. Its relations and evidence cascade off the
   * FK `ON DELETE cascade`, so no orphan relation/evidence rows remain.
   */
  delete(id: string, workspaceId: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .delete(entities)
        .where(and(eq(entities.id, id), eq(entities.workspaceId, workspaceId)))
        .then(() => undefined),
    );
  }

  /** One page of entity list rows plus the filter-wide total. */
  listPaginated(
    workspaceId: string,
    filter: ListEntitiesFilter,
  ): ResultAsync<Paged<EntityListRow>, Error> {
    const conds = [eq(entities.workspaceId, workspaceId)];
    if (filter.search) conds.push(ilike(entities.name, `%${filter.search}%`));
    if (filter.type) conds.push(eq(entities.type, filter.type));
    const db = this.db;
    return tryAsync(
      Promise.all([
        db
          .select({
            id: entities.id,
            name: entities.name,
            type: entities.type,
            createdAt: entities.createdAt,
          })
          .from(entities)
          .where(and(...conds))
          .orderBy(desc(entities.createdAt))
          .limit(filter.limit)
          .offset(filter.offset),
        db
          .select({ total: count() })
          .from(entities)
          .where(and(...conds)),
      ]).then(([items, [countResult]]) => ({
        items,
        total: countResult?.total ?? 0,
      })),
    );
  }

  /** Distinct entity types in a workspace, sorted — the list-view facet. */
  listTypes(workspaceId: string): ResultAsync<string[], Error> {
    return tryAsync(
      this.db
        .selectDistinct({ type: entities.type })
        .from(entities)
        .where(eq(entities.workspaceId, workspaceId))
        .then((rows) => rows.map((r) => r.type).sort()),
    );
  }

  /** Number of entities in a workspace. */
  countForWorkspace(workspaceId: string): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(entities)
        .where(eq(entities.workspaceId, workspaceId))
        .then((rows) => rows[0]?.n ?? 0),
    );
  }

  /**
   * Slim id/name/type rows for graph rendering — the whole workspace, or
   * just `ids` when provided (a neighborhood subset).
   */
  listGraphNodes(
    workspaceId: string,
    ids?: string[],
  ): ResultAsync<GraphNodeRow[], Error> {
    const conds = [eq(entities.workspaceId, workspaceId)];
    if (ids) {
      if (ids.length === 0) return okAsync([]);
      conds.push(inArray(entities.id, ids));
    }
    return tryAsync(
      this.db
        .select({ id: entities.id, name: entities.name, type: entities.type })
        .from(entities)
        .where(and(...conds)),
    );
  }
}

export type EntityListRow = {
  id: string;
  name: string;
  type: string;
  createdAt: Date | null;
};

export type ListEntitiesFilter = {
  search?: string;
  type?: string;
  limit: number;
  offset: number;
};

export type GraphNodeRow = { id: string; name: string; type: string };
