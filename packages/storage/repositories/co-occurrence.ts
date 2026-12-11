import type { ResultAsync } from "@onrails/result";
import {
  type Relation,
  RelationSchema,
  toBatches,
  tryAsync,
} from "@renkonos/core";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { Repository, type Tx } from "../repo-kit";
import { evidence, relations } from "../schema";
import { upsertRelationRows } from "./relation";

/** Relation type for evidence-inferred co-occurrence edges. */
export const CO_OCCURS_RELATION_TYPE = "CO_OCCURS";

export type CoOccurrenceSweepOptions = {
  /**
   * Minimum number of distinct shared chunks before a pair earns an
   * inferred edge. Default 2 — a single shared chunk is usually just
   * proximity, two starts looking like a real association.
   */
  minSharedChunks?: number;
  /** Cap on pairs processed per sweep, strongest support first. Default 500. */
  maxPairs?: number;
};

export type CoOccurrenceSweepSummary = {
  /** Qualifying pairs found this sweep. */
  pairs: number;
  /** CO_OCCURS relations created or refreshed. */
  upserted: number;
  /** Stale inferred relations removed (support dropped / explicit edge appeared). */
  pruned: number;
};

type PairRow = {
  a_id: string;
  b_id: string;
  cnt: number;
  chunk_ids: string[];
};

/**
 * Bun's SQL driver returns uuid[] aggregates as their Postgres text form
 * ("{id1,id2}") rather than a JS array — normalize both shapes.
 */
const toUuidArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(String)
    : String(value)
        .replace(/[{}]/g, "")
        .split(",")
        .filter((id) => id.length > 0);

/**
 * Entity pairs repeatedly mentioned in the same chunks but with no
 * explicit extracted relation between them. Derived purely from the
 * evidence table — zero LLM tokens. Pairs are canonicalized a < b so the
 * relation natural key dedupes; pairs that already have any non-inferred
 * relation (either direction) are excluded.
 */
async function listQualifyingPairs(
  tx: Tx,
  workspaceId: string,
  minSharedChunks: number,
  maxPairs: number,
): Promise<PairRow[]> {
  const rows = await tx.execute(sql`
    SELECT
      e1.entity_id AS a_id,
      e2.entity_id AS b_id,
      COUNT(DISTINCT e1.chunk_id)::int AS cnt,
      ARRAY_AGG(DISTINCT e1.chunk_id) AS chunk_ids
    FROM evidence e1
    JOIN evidence e2
      ON e1.chunk_id = e2.chunk_id
     AND e1.workspace_id = e2.workspace_id
     AND e1.entity_id < e2.entity_id
    WHERE e1.workspace_id = ${workspaceId}
      AND e1.entity_id IS NOT NULL
      AND e2.entity_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM relations r
        WHERE r.workspace_id = e1.workspace_id
          AND r.type <> ${CO_OCCURS_RELATION_TYPE}
          AND ((r.from_id = e1.entity_id AND r.to_id = e2.entity_id)
            OR (r.from_id = e2.entity_id AND r.to_id = e1.entity_id))
      )
    GROUP BY e1.entity_id, e2.entity_id
    HAVING COUNT(DISTINCT e1.chunk_id) >= ${minSharedChunks}
    ORDER BY cnt DESC
    LIMIT ${maxPairs}
  `);
  return Array.from(rows as Iterable<PairRow>).map((row) => ({
    a_id: row.a_id,
    b_id: row.b_id,
    cnt: Number(row.cnt),
    chunk_ids: toUuidArray(row.chunk_ids),
  }));
}

/** Rows per evidence INSERT — keeps bind params well under Postgres' 65535. */
const EVIDENCE_INSERT_BATCH = 1000;

type EvidenceInsert = typeof evidence.$inferInsert;

const pairKey = (fromId: string, toId: string): string => `${fromId} ${toId}`;

const inferredEdgeCandidate = (workspaceId: string, pair: PairRow): Relation =>
  RelationSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    fromId: pair.a_id,
    toId: pair.b_id,
    type: CO_OCCURS_RELATION_TYPE,
    metadata: { inferred: true, cooccurrenceCount: pair.cnt },
  });

/**
 * Upserts every pair's CO_OCCURS edge in one multi-row statement, then
 * attaches the shared chunks as evidence in batched multi-row inserts.
 * Evidence for an inferred edge = the shared chunks themselves, so
 * graph_get_evidence answers "why does this edge exist" with the
 * co-mentioning passages. Idempotent via the partial unique index.
 * Pairs are unique on (a, b) from the GROUP BY, so the natural keys
 * `upsertRelationRows` requires to be distinct already are.
 */
async function upsertInferredEdges(
  tx: Tx,
  workspaceId: string,
  pairs: PairRow[],
): Promise<Relation[]> {
  const persisted = await upsertRelationRows(
    tx,
    pairs.map((pair) => inferredEdgeCandidate(workspaceId, pair)),
  );
  const idByPair = new Map(
    persisted.map((r) => [pairKey(r.fromId, r.toId), r.id]),
  );
  const evidenceRows = pairs.flatMap((pair): EvidenceInsert[] => {
    const relationId = idByPair.get(pairKey(pair.a_id, pair.b_id));
    return relationId
      ? pair.chunk_ids.map((chunkId) => ({
          id: crypto.randomUUID(),
          workspaceId,
          relationId,
          chunkId,
          metadata: {},
        }))
      : [];
  });
  for (const batch of toBatches(evidenceRows, EVIDENCE_INSERT_BATCH)) {
    await tx.insert(evidence).values(batch).onConflictDoNothing();
  }
  return persisted;
}

async function pruneStaleInferred(
  tx: Tx,
  workspaceId: string,
  keepIds: string[],
): Promise<number> {
  const stale = await tx
    .delete(relations)
    .where(
      and(
        eq(relations.workspaceId, workspaceId),
        eq(relations.type, CO_OCCURS_RELATION_TYPE),
        sql`${relations.metadata} ->> 'inferred' = 'true'`,
        keepIds.length > 0 ? notInArray(relations.id, keepIds) : undefined,
      ),
    )
    .returning({ id: relations.id });
  return stale.length;
}

export class CoOccurrenceRepository extends Repository {
  /**
   * One full co-occurrence pass for a workspace: derive qualifying pairs
   * from evidence, upsert an inferred CO_OCCURS relation per pair
   * (refreshing `cooccurrenceCount`), attach the shared chunks as the
   * edge's evidence, and prune inferred edges that no longer qualify —
   * support dropped below threshold, or an explicit relation appeared.
   *
   * Idempotent: re-running with unchanged evidence is a no-op apart from
   * `updatedAt` refreshes. Runs in one transaction so a sweep can't leave
   * half-pruned state. Workspace-scoped; cost is bounded by the evidence
   * self-join plus `maxPairs`.
   */
  sweep(
    workspaceId: string,
    options: CoOccurrenceSweepOptions = {},
  ): ResultAsync<CoOccurrenceSweepSummary, Error> {
    const minSharedChunks = options.minSharedChunks ?? 2;
    const maxPairs = options.maxPairs ?? 500;
    return tryAsync(
      this.db.transaction(async (tx) => {
        const pairs = await listQualifyingPairs(
          tx,
          workspaceId,
          minSharedChunks,
          maxPairs,
        );
        const persisted = await upsertInferredEdges(tx, workspaceId, pairs);
        const keepIds = persisted.map((r) => r.id);
        const pruned = await pruneStaleInferred(tx, workspaceId, keepIds);
        return { pairs: pairs.length, upserted: keepIds.length, pruned };
      }),
    );
  }
}
