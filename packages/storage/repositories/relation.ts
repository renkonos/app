import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import {
  type Artifact,
  ArtifactSchema,
  type Chunk,
  ChunkSchema,
  type Evidence,
  EvidenceSchema,
  RELATION_WEIGHT,
  type Relation,
  RelationSchema,
  type RelationSupersession,
  tryAsync,
} from "@renkonos/core";
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  type Db,
  type Paged,
  parseRows,
  Repository,
  type Tx,
  withValidated,
} from "../repo-kit";
import { artifacts, chunks, entities, evidence, relations } from "../schema";

/**
 * Opt-in graph-traversal filter. Omitted (or all-unset) → every relation is
 * returned, so default views keep showing former + low-confidence edges
 * (the dashboard badges them rather than hiding them). Callers that want a
 * "currently valid, confident" walk pass these explicitly.
 */
export type RelationFilter = {
  /** Keep only relations valid at `at`: `valid_to` null or in the future. */
  currentlyValid?: boolean;
  /** Keep only relations with `confidence >= minConfidence`. */
  minConfidence?: number;
  /** Reference instant for `currentlyValid`; defaults to now. */
  at?: Date;
  /**
   * Keep only relations valid at this instant under the full
   * isRelationValidAt rule (not retracted, `valid_from <= at < valid_to`).
   * Capped fetches need it in SQL so expired edges can't fill the LIMIT.
   */
  validAt?: Date;
};

/** SQL conditions for a {@link RelationFilter}, to AND into a relations query. */
function relationFilterConditions(filter?: RelationFilter): SQL[] {
  if (!filter) return [];
  const conds: SQL[] = [];
  if (filter.currentlyValid) {
    const at = filter.at ?? new Date();
    const valid = or(isNull(relations.validTo), gt(relations.validTo, at));
    if (valid) conds.push(valid);
    // Retracted assertions are excluded regardless of `at` — see
    // isRelationValidAt, the JS-side owner of the same rule.
    conds.push(isNull(relations.invalidatedAt));
  }
  if (filter.validAt) {
    const at = filter.validAt;
    const started = or(
      isNull(relations.validFrom),
      lte(relations.validFrom, at),
    );
    const notEnded = or(isNull(relations.validTo), gt(relations.validTo, at));
    if (started) conds.push(started);
    if (notEnded) conds.push(notEnded);
    conds.push(isNull(relations.invalidatedAt));
  }
  if (filter.minConfidence !== undefined) {
    conds.push(gte(relations.confidence, filter.minConfidence));
  }
  return conds;
}

/**
 * `relations.id IN` each entity's `n` strongest edges (filter applied first),
 * via a LATERAL top-n per entity on idx_relations_from_id / _to_id.
 */
const strongestPerEntity = (
  entityIds: string[],
  workspaceId: string,
  filter: RelationFilter | undefined,
  n: number,
): SQL => {
  const ids = sql.join(
    entityIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const conds = sql.join(
    [
      sql`${relations.workspaceId} = ${workspaceId}`,
      sql`(${relations.fromId} = f.id OR ${relations.toId} = f.id)`,
      ...relationFilterConditions(filter),
    ],
    sql` AND `,
  );
  return sql`${relations.id} IN (
    SELECT ranked.id FROM unnest(ARRAY[${ids}]) AS f(id)
    CROSS JOIN LATERAL (
      SELECT ${relations.id} AS id FROM ${relations}
      WHERE ${conds}
      ORDER BY ${relations.weight} * ${relations.confidence} DESC, ${relations.id}
      LIMIT ${n}
    ) AS ranked
  )`;
};

/** Edge-strength order for capped walks: `weight × confidence` desc, then id. */
const strongestFirst = [
  desc(sql`${relations.weight} * ${relations.confidence}`),
  relations.id,
];

export type EvidenceContextRow = {
  evidence: Evidence;
  chunk: Chunk;
  artifact: Artifact;
};

/** An entity and one chunk it is evidenced in. */
export type EntityChunkLink = { chunkId: string; entityId: string };

/** An entity and one entity it shares an edge with, in either direction. */
export type NeighborLink = { entityId: string; neighborId: string };

const rowToRelation = (row: typeof relations.$inferSelect): Relation =>
  RelationSchema.parse(row);

type RelationEndpoints = { fromId: string; toId: string };

/** Both undirected views of one edge, kept only for the requested entities. */
const neighborLinks = (
  edge: RelationEndpoints,
  wanted: Set<string>,
): NeighborLink[] => {
  if (edge.fromId === edge.toId) return [];
  const forward = wanted.has(edge.fromId)
    ? [{ entityId: edge.fromId, neighborId: edge.toId }]
    : [];
  const backward = wanted.has(edge.toId)
    ? [{ entityId: edge.toId, neighborId: edge.fromId }]
    : [];
  return [...forward, ...backward];
};

/**
 * The natural key is a *partial* unique index over believed assertions
 * (`invalidated_at is null`), so every ON CONFLICT against it must repeat the
 * predicate for Postgres to infer the right index. Single-sourced here so the
 * batched and single-row upserts can't drift apart.
 */
const liveNaturalKey = sql`${relations.invalidatedAt} is null`;

/**
 * Insert-or-update against the (workspace_id, from_id, to_id, type)
 * natural key, returning the canonical row. Mirrors {@link upsertEntityRow}:
 * accepts Db or Tx so graph extraction runs it inside its per-chunk
 * transaction, and the conflict semantics live in one place. Throws on an
 * empty RETURNING (impossible for DO UPDATE) — aborts the enclosing tx.
 */
export async function upsertRelationRow(
  db: Db | Tx,
  validated: Relation,
): Promise<Relation> {
  const [upsertedRow] = await db
    .insert(relations)
    .values(validated)
    .onConflictDoUpdate({
      target: [
        relations.workspaceId,
        relations.fromId,
        relations.toId,
        relations.type,
      ],
      targetWhere: liveNaturalKey,
      set: {
        // Re-extraction refreshes the temporal window from the latest
        // assertion; `weight` is deliberately NOT touched here so
        // feedback-learned usefulness survives re-ingestion. Undefined
        // temporal fields are skipped by drizzle, preserving a prior
        // `valid_to` (former-marking) instead of nulling it. Confidence
        // takes the max across observations rather than the latest value —
        // one low-confidence re-extraction shouldn't demote a fact multiple
        // passes already corroborated.
        confidence: sql`GREATEST(${relations.confidence}, ${validated.confidence})`,
        validFrom: validated.validFrom,
        validTo: validated.validTo,
        metadata: validated.metadata,
        updatedAt: new Date(),
      },
    })
    .returning();

  if (!upsertedRow) {
    throw new Error(
      "relation upsert: no row returned from ON CONFLICT DO UPDATE",
    );
  }
  return rowToRelation(upsertedRow);
}

/**
 * Batched {@link upsertRelationRow}: one multi-row INSERT on the
 * (workspace_id, from_id, to_id, type) natural key. Callers MUST dedupe by
 * that key first (Postgres aborts on two VALUES rows hitting one conflict
 * target). `confidence` still takes GREATEST across observations, `weight`
 * stays untouched, and temporal fields fall back to the stored value when the
 * incoming row omits them — `COALESCE(excluded.*, relations.*)` reproduces the
 * single-row helper's "undefined is skipped" (former-marking survives).
 */
export async function upsertRelationRows(
  db: Db | Tx,
  validated: Relation[],
): Promise<Relation[]> {
  if (validated.length === 0) return [];
  // Sorted by natural key for deterministic lock order across concurrent
  // statements — same deadlock rationale as upsertEntityRows.
  const naturalKey = (r: Relation) =>
    `${r.workspaceId} ${r.fromId} ${r.toId} ${r.type}`;
  const sorted = [...validated].sort((a, b) => {
    const ka = naturalKey(a);
    const kb = naturalKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const upserted = await db
    .insert(relations)
    .values(sorted)
    .onConflictDoUpdate({
      target: [
        relations.workspaceId,
        relations.fromId,
        relations.toId,
        relations.type,
      ],
      targetWhere: liveNaturalKey,
      set: {
        confidence: sql`GREATEST(${relations.confidence}, excluded.confidence)`,
        validFrom: sql`COALESCE(excluded.valid_from, ${relations.validFrom})`,
        validTo: sql`COALESCE(excluded.valid_to, ${relations.validTo})`,
        metadata: sql`excluded.metadata`,
        updatedAt: new Date(),
      },
    })
    .returning();
  return upserted.map(rowToRelation);
}

/** A `(fromId, type)` pair whose live edges need reconciling. */
export type RelationSubjectKey = { fromId: string; type: string };

/**
 * Every open assertion on the given `(from_id, type)` subjects: not closed
 * (`valid_to is null`) and not retracted. This is the input to
 * `planRelationSupersessions` — the extraction path can only see its own
 * chunk, so conflicting assertions from earlier ingests have to be read back
 * out of the table before the timeline can be chained (#252).
 */
export async function findLiveRelationsForSubjects(
  db: Db | Tx,
  workspaceId: string,
  subjects: readonly RelationSubjectKey[],
): Promise<Relation[]> {
  if (subjects.length === 0) return [];
  const matches = subjects
    .map((s) => and(eq(relations.fromId, s.fromId), eq(relations.type, s.type)))
    .filter((c): c is SQL => c !== undefined);
  const anySubject = or(...matches);
  if (!anySubject) return [];
  const rows = await db
    .select()
    .from(relations)
    .where(
      and(
        eq(relations.workspaceId, workspaceId),
        isNull(relations.validTo),
        isNull(relations.invalidatedAt),
        anySubject,
      ),
    );
  return rows.map(rowToRelation);
}

/**
 * Closes superseded edges: writes `valid_to` and records the superseding
 * relation id under `metadata.supersededBy` so the chain stays walkable.
 * `invalidated_at` is deliberately untouched — the fact was true for its
 * interval, so as-of reads in that window must still return it.
 *
 * One UPDATE per closure rather than a CASE fan-out: a chunk supersedes a
 * handful of edges at most, and the batched form buys nothing for the
 * readability it costs.
 */
export async function closeSupersededRelations(
  db: Db | Tx,
  workspaceId: string,
  closures: readonly RelationSupersession[],
): Promise<void> {
  for (const closure of closures) {
    await db
      .update(relations)
      .set({
        validTo: closure.validTo,
        metadata: sql`${relations.metadata} || ${JSON.stringify({
          supersededBy: closure.supersededBy,
        })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(relations.id, closure.relationId),
          eq(relations.workspaceId, workspaceId),
        ),
      );
  }
}

/** Fields a relation update may patch; absent keys are left unchanged. */
export type UpdateRelationFields = {
  weight?: number;
  validFrom?: Date | null;
  validTo?: Date | null;
};

export class RelationRepository extends Repository {
  /** See {@link upsertRelationRow} for the conflict semantics. */
  upsert(relation: Relation): ResultAsync<Relation, Error> {
    return withValidated(
      () => RelationSchema.parse(relation),
      (validated) => tryAsync(upsertRelationRow(this.db, validated)),
    );
  }

  createEvidence(ev: Evidence): ResultAsync<void, Error> {
    return withValidated(
      () => EvidenceSchema.parse(ev),
      (validated) =>
        tryAsync(
          this.db
            .insert(evidence)
            .values(validated)
            .then(() => undefined),
        ),
    );
  }

  /**
   * Delete a single relation by id. Its evidence rows cascade off the FK
   * `ON DELETE cascade`.
   */
  delete(id: string, workspaceId: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .delete(relations)
        .where(
          and(eq(relations.id, id), eq(relations.workspaceId, workspaceId)),
        )
        .then(() => undefined),
    );
  }

  /**
   * Adjust one relation's learned weight by `delta`, clamped to
   * [MIN, MAX] in SQL so concurrent feedback can't push it out of bounds.
   * Returns the updated relation, or Err when no edge matches.
   */
  applyFeedback(
    relationId: string,
    workspaceId: string,
    delta: number,
  ): ResultAsync<Relation, Error> {
    return tryAsync(
      this.db
        .update(relations)
        .set({
          weight: sql`LEAST(${RELATION_WEIGHT.MAX}, GREATEST(${RELATION_WEIGHT.MIN}, ${relations.weight} + ${delta}))`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(relations.id, relationId),
            eq(relations.workspaceId, workspaceId),
          ),
        )
        .returning(),
    )
      .andThen(parseRows(rowToRelation))
      .andThen(([relation]) =>
        relation
          ? okAsync(relation)
          : errAsync(new Error(`Relation not found: ${relationId}`)),
      );
  }

  /**
   * Patch a relation's weight and/or validity window. Only the provided
   * fields change; `validFrom`/`validTo` accept null to clear (unbounded).
   * Returns the updated relation, or Err when no edge matches.
   */
  update(
    relationId: string,
    workspaceId: string,
    fields: UpdateRelationFields,
  ): ResultAsync<Relation, Error> {
    return tryAsync(
      this.db
        .update(relations)
        .set({
          ...(fields.weight !== undefined ? { weight: fields.weight } : {}),
          ...("validFrom" in fields ? { validFrom: fields.validFrom } : {}),
          ...("validTo" in fields ? { validTo: fields.validTo } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(relations.id, relationId),
            eq(relations.workspaceId, workspaceId),
          ),
        )
        .returning(),
    )
      .andThen(parseRows(rowToRelation))
      .andThen(([relation]) =>
        relation
          ? okAsync(relation)
          : errAsync(new Error(`Relation not found: ${relationId}`)),
      );
  }

  /**
   * Pull every off-baseline weight a `DECAY` fraction back toward
   * baseline so stale reinforcement fades. Moving toward baseline stays
   * in-bounds, so no clamp needed. Returns the number of edges nudged.
   */
  decayWeights(workspaceId: string): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .update(relations)
        .set({
          weight: sql`${relations.weight} + (${RELATION_WEIGHT.BASELINE} - ${relations.weight}) * ${RELATION_WEIGHT.DECAY}`,
        })
        .where(
          and(
            eq(relations.workspaceId, workspaceId),
            sql`${relations.weight} <> ${RELATION_WEIGHT.BASELINE}`,
          ),
        ),
      // Bun.sql reports rows written as a `count` accessor on the result
      // array; drizzle's bun-sql result type only models the rows.
    ).map((result) => Number(Reflect.get(result, "count") ?? 0));
  }

  findBetween(
    fromId: string,
    toId: string,
    workspaceId: string,
  ): ResultAsync<Relation[], Error> {
    return tryAsync(
      this.db.query.relations.findMany({
        where: and(
          eq(relations.fromId, fromId),
          eq(relations.toId, toId),
          eq(relations.workspaceId, workspaceId),
        ),
      }),
    ).andThen(parseRows(rowToRelation));
  }

  /**
   * Finds all relations (incoming and outgoing) for a specific entity.
   */
  findAllForEntity(
    entityId: string,
    workspaceId: string,
    filter?: RelationFilter,
  ): ResultAsync<Relation[], Error> {
    return tryAsync(
      this.db.query.relations.findMany({
        where: and(
          eq(relations.workspaceId, workspaceId),
          or(eq(relations.fromId, entityId), eq(relations.toId, entityId)),
          ...relationFilterConditions(filter),
        ),
      }),
    ).andThen(parseRows(rowToRelation));
  }

  /**
   * All relations touching any entity in `entityIds` (incoming or
   * outgoing), in one query. Drives a hop of the graph-expanded search
   * walk without N per-entity round trips.
   *
   * `limit` keeps only the strongest edges (`weight × confidence` desc, id
   * as tie-break) — the per-hop cap that stops a hub frontier from pulling
   * and Zod-parsing thousands of rows. Absent → every edge, unordered.
   * `perEntityLimit` first keeps each entity's strongest edges, so one hub
   * can't fill `limit` and starve the rest of the frontier.
   */
  findForEntities(
    entityIds: string[],
    workspaceId: string,
    filter?: RelationFilter,
    limit?: number,
    perEntityLimit?: number,
  ): ResultAsync<Relation[], Error> {
    return entityIds.length === 0
      ? okAsync([])
      : tryAsync(
          this.db.query.relations.findMany({
            where: and(
              eq(relations.workspaceId, workspaceId),
              or(
                inArray(relations.fromId, entityIds),
                inArray(relations.toId, entityIds),
              ),
              ...relationFilterConditions(filter),
              ...(perEntityLimit === undefined
                ? []
                : [
                    strongestPerEntity(
                      entityIds,
                      workspaceId,
                      filter,
                      perEntityLimit,
                    ),
                  ]),
            ),
            ...(limit === undefined ? {} : { orderBy: strongestFirst, limit }),
          }),
        ).andThen(parseRows(rowToRelation));
  }

  /**
   * Undirected 1-hop neighbors of each of `entityIds`. One row per
   * (entity, neighbor); direction is collapsed because a shared collaborator
   * is evidence of sameness regardless of which way the predicate points.
   * Self-loops are dropped. Backed by idx_relations_from_id / _to_id.
   *
   * Bounded by the edges touching the given entities, so callers should pass
   * a candidate set (merge pairs) rather than a whole workspace.
   */
  neighborIdsFor(
    entityIds: string[],
    workspaceId: string,
  ): ResultAsync<NeighborLink[], Error> {
    if (entityIds.length === 0) return okAsync([]);
    const wanted = new Set(entityIds);
    return tryAsync(
      this.db
        .selectDistinct({ fromId: relations.fromId, toId: relations.toId })
        .from(relations)
        .where(
          and(
            eq(relations.workspaceId, workspaceId),
            or(
              inArray(relations.fromId, entityIds),
              inArray(relations.toId, entityIds),
            ),
          ),
        ),
    ).map((rows) => rows.flatMap((r) => neighborLinks(r, wanted)));
  }

  /**
   * Maps entities to the chunks they're evidenced in (entity → chunk via
   * the evidence table), for the given entity set. The graph-expanded
   * search branch turns expanded entities into candidate chunks through
   * this link.
   */
  findChunkIdsForEntities(
    entityIds: string[],
    workspaceId: string,
  ): ResultAsync<EntityChunkLink[], Error> {
    if (entityIds.length === 0) return okAsync([]);
    return tryAsync(
      this.db
        .selectDistinct({
          chunkId: evidence.chunkId,
          entityId: evidence.entityId,
        })
        .from(evidence)
        .where(
          and(
            eq(evidence.workspaceId, workspaceId),
            inArray(evidence.entityId, entityIds),
          ),
        ),
    ).map((rows) =>
      rows.flatMap((r) =>
        r.entityId ? [{ chunkId: r.chunkId, entityId: r.entityId }] : [],
      ),
    );
  }

  /**
   * Returns the set of chunkIds (from the given list) that already have any
   * evidence row in this profile. Used to skip already-extracted chunks
   * when re-running graph extraction over an existing artifact.
   */
  findChunksWithEvidence(
    chunkIds: string[],
    workspaceId: string,
  ): ResultAsync<Set<string>, Error> {
    return chunkIds.length === 0
      ? okAsync(new Set<string>())
      : tryAsync(
          this.db
            .selectDistinct({ chunkId: evidence.chunkId })
            .from(evidence)
            .where(
              and(
                eq(evidence.workspaceId, workspaceId),
                inArray(evidence.chunkId, chunkIds),
              ),
            ),
        ).map((rows) => new Set(rows.map((r) => r.chunkId)));
  }

  /**
   * Entity ids within `hops` relations of `seedId` (inclusive of the seed),
   * via a recursive CTE on `relations`. Each step crosses to the *other*
   * endpoint of any edge touching a frontier node; `UNION` (not `UNION ALL`)
   * dedupes, which also bounds the recursion. Direction-agnostic — the graph
   * is undirected for traversal purposes.
   *
   * Backs the dashboard's server-side graph neighborhood (so a 50k-entity
   * workspace ships only the local subgraph) and is reusable for
   * graph-expanded search. `hops` should be small (1–4); the seed is always
   * present at depth 0 even with no relations.
   */
  neighborhoodEntityIds(
    workspaceId: string,
    seedId: string,
    hops: number,
  ): ResultAsync<string[], Error> {
    return hops < 0
      ? okAsync([seedId])
      : tryAsync(
          this.db.execute(sql`
        WITH RECURSIVE nb(id, depth) AS (
          SELECT ${seedId}::uuid, 0
          UNION
          SELECT
            CASE WHEN r.from_id = nb.id THEN r.to_id ELSE r.from_id END,
            nb.depth + 1
          FROM ${relations} r
          JOIN nb ON (r.from_id = nb.id OR r.to_id = nb.id)
          WHERE r.workspace_id = ${workspaceId} AND nb.depth < ${hops}
        )
        SELECT DISTINCT id FROM nb
      `),
        ).map((rows) => (rows as unknown as { id: string }[]).map((r) => r.id));
  }

  /**
   * Highest-degree entity in a workspace (most relations touching it), the
   * default seed for the graph view on large workspaces. Ties break toward
   * the most recently created entity. Null for an empty workspace.
   */
  mostConnectedEntityId(
    workspaceId: string,
  ): ResultAsync<string | null, Error> {
    return tryAsync(
      this.db.execute(sql`
        SELECT e.id AS id
        FROM entities e
        LEFT JOIN ${relations} r
          ON (r.from_id = e.id OR r.to_id = e.id)
         AND r.workspace_id = e.workspace_id
        WHERE e.workspace_id = ${workspaceId}
        GROUP BY e.id, e.created_at
        ORDER BY count(r.id) DESC, e.created_at DESC
        LIMIT 1
      `),
    ).map((rows) => (rows as unknown as { id: string }[])[0]?.id ?? null);
  }

  /**
   * Finds all evidence for a specific entity or relation.
   */
  findEvidenceFor(
    targetId: string,
    workspaceId: string,
  ): ResultAsync<Evidence[], Error> {
    return tryAsync(
      this.db.query.evidence.findMany({
        where: and(
          eq(evidence.workspaceId, workspaceId),
          or(
            eq(evidence.entityId, targetId),
            eq(evidence.relationId, targetId),
          ),
        ),
      }),
    ).andThen(parseRows((row) => EvidenceSchema.parse(row)));
  }

  /**
   * Evidence for an entity/relation with its source chunk + artifact in
   * a single joined query — replaces the per-evidence two-hop hydration
   * (2N round trips for N evidence rows). Inner joins are safe: chunk
   * and artifact deletes cascade to evidence, so an evidence row's
   * sources always exist.
   */
  findEvidenceContext(
    targetId: string,
    workspaceId: string,
  ): ResultAsync<EvidenceContextRow[], Error> {
    return tryAsync(
      this.db
        .select({ evidence, chunk: chunks, artifact: artifacts })
        .from(evidence)
        .innerJoin(
          chunks,
          and(
            eq(chunks.id, evidence.chunkId),
            eq(chunks.workspaceId, evidence.workspaceId),
          ),
        )
        .innerJoin(
          artifacts,
          and(
            eq(artifacts.id, chunks.artifactId),
            eq(artifacts.workspaceId, evidence.workspaceId),
          ),
        )
        .where(
          and(
            eq(evidence.workspaceId, workspaceId),
            or(
              eq(evidence.entityId, targetId),
              eq(evidence.relationId, targetId),
            ),
          ),
        ),
    ).andThen(
      parseRows((row) => ({
        evidence: EvidenceSchema.parse(row.evidence),
        chunk: ChunkSchema.parse(row.chunk),
        artifact: ArtifactSchema.parse(row.artifact),
      })),
    );
  }

  /**
   * One page of relation list rows plus the filter-wide total, with the
   * endpoint entity names resolved for display.
   */
  listPaginated(
    workspaceId: string,
    filter: ListRelationsFilter,
  ): ResultAsync<Paged<RelationListRow>, Error> {
    const conds = [eq(relations.workspaceId, workspaceId)];
    if (filter.fromId) conds.push(eq(relations.fromId, filter.fromId));
    if (filter.toId) conds.push(eq(relations.toId, filter.toId));
    if (filter.type) conds.push(eq(relations.type, filter.type));
    const db = this.db;
    return tryAsync(
      Promise.all([
        db
          .select({
            id: relations.id,
            type: relations.type,
            fromId: relations.fromId,
            toId: relations.toId,
            fromName: sql<string>`(SELECT ${entities.name} FROM ${entities} WHERE ${entities.id} = ${relations.fromId})`,
            toName: sql<string>`(SELECT ${entities.name} FROM ${entities} WHERE ${entities.id} = ${relations.toId})`,
            createdAt: relations.createdAt,
          })
          .from(relations)
          .where(and(...conds))
          .orderBy(desc(relations.createdAt))
          .limit(filter.limit)
          .offset(filter.offset),
        db
          .select({ total: count() })
          .from(relations)
          .where(and(...conds)),
      ]).then(([items, [countResult]]) => ({
        items,
        total: countResult?.total ?? 0,
      })),
    );
  }

  /** Distinct relation types in a workspace, sorted — the list-view facet. */
  listTypes(workspaceId: string): ResultAsync<string[], Error> {
    return tryAsync(
      this.db
        .selectDistinct({ type: relations.type })
        .from(relations)
        .where(eq(relations.workspaceId, workspaceId))
        .then((rows) => rows.map((r) => r.type).sort()),
    );
  }

  /**
   * Every relation touching `entityId`, with the *other* endpoint's name
   * and the direction relative to the entity — the entity-detail view.
   */
  listForEntityWithNames(
    workspaceId: string,
    entityId: string,
  ): ResultAsync<EntityRelationRow[], Error> {
    return tryAsync(
      this.db
        .select({
          id: relations.id,
          type: relations.type,
          fromId: relations.fromId,
          toId: relations.toId,
          targetName: sql<string>`CASE
            WHEN ${relations.fromId} = ${entityId} THEN (SELECT ${entities.name} FROM ${entities} WHERE ${entities.id} = ${relations.toId})
            ELSE (SELECT ${entities.name} FROM ${entities} WHERE ${entities.id} = ${relations.fromId})
          END`,
          direction: sql<string>`CASE
            WHEN ${relations.fromId} = ${entityId} THEN 'outgoing'
            ELSE 'incoming'
          END`,
        })
        .from(relations)
        .where(
          and(
            eq(relations.workspaceId, workspaceId),
            sql`(${relations.fromId} = ${entityId} OR ${relations.toId} = ${entityId})`,
          ),
        ),
    );
  }

  /**
   * Slim edge rows for graph rendering — the whole workspace, or only the
   * edges *among* `ids` when provided (a neighborhood subset). Raw
   * `metadata` is returned so the caller derives display flags (e.g.
   * inferred co-occurrence edges).
   */
  listGraphLinks(
    workspaceId: string,
    ids?: string[],
  ): ResultAsync<GraphLinkRow[], Error> {
    // Retracted assertions are hidden from the graph view entirely; former
    // facts (`valid_to` in the past) stay and are badged by the renderer.
    const conds = [
      eq(relations.workspaceId, workspaceId),
      isNull(relations.invalidatedAt),
    ];
    if (ids) {
      if (ids.length === 0) return okAsync([]);
      conds.push(inArray(relations.fromId, ids), inArray(relations.toId, ids));
    }
    return tryAsync(
      this.db
        .select({
          fromId: relations.fromId,
          toId: relations.toId,
          type: relations.type,
          metadata: relations.metadata,
          weight: relations.weight,
          confidence: relations.confidence,
          validTo: relations.validTo,
        })
        .from(relations)
        .where(and(...conds)),
    );
  }
}

export type ListRelationsFilter = {
  fromId?: string;
  toId?: string;
  type?: string;
  limit: number;
  offset: number;
};

export type RelationListRow = {
  id: string;
  type: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  createdAt: Date | null;
};

export type EntityRelationRow = {
  id: string;
  type: string;
  fromId: string;
  toId: string;
  targetName: string;
  direction: string;
};

export type GraphLinkRow = {
  fromId: string;
  toId: string;
  type: string;
  metadata: unknown;
  weight: number;
  confidence: number;
  validTo: Date | null;
};
