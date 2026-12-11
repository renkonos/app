import { ok, type ResultAsync } from "@onrails/result";
import {
  EMPTY_CHILD_COUNTS,
  type IngestionJob,
  type IngestionJobChildCounts,
  type IngestionJobInput,
  IngestionJobInputSchema,
  IngestionJobSchema,
  type IngestionJobStatus,
  IngestionJobStatusSchema,
  type IngestionWarning,
  toBatches,
  toError,
  tryAsync,
  type WorkerHeartbeatMetadata,
} from "@renkonos/core";
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { type Db, Repository, type Tx, withValidated } from "../repo-kit";
import { ingestionJobs } from "../schema";

type Row = typeof ingestionJobs.$inferSelect;
type IdRow = { id: string };

const rowToIngestionJob = (row: Row): IngestionJob =>
  IngestionJobSchema.parse(row);

function stableNormalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableNormalize(item));
  }
  if (isPlainRecord(value)) {
    const entries = Object.entries(value)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, inner]) => [key, stableNormalize(inner)] as const);
    return Object.fromEntries(entries);
  }
  return value;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const buildRequestHash = (input: IngestionJobInput): string =>
  Bun.hash(JSON.stringify(stableNormalize(input))).toString();

const whereRunningJob = (jobId: string) =>
  and(eq(ingestionJobs.id, jobId), eq(ingestionJobs.status, "running"));

const hasAffectedRows = (rows: IdRow[]): boolean => rows.length > 0;

const canceledUpdatePayload = (errorMessage: string, now: Date) => ({
  status: "canceled" as const,
  errorCode: "canceled",
  errorMessage,
  claimedBy: null,
  finishedAt: now,
  updatedAt: now,
});

export type EnqueueIngestionJobInput = {
  workspaceId: string;
  input: IngestionJobInput;
  maxAttempts?: number;
  runAfter?: Date;
  /** Expander that fanned this job out — see `countChildren`. */
  parentJobId?: string;
};

/** Per-item result of `enqueueMany`, positional with the input array. */
export type EnqueueManyOutcome =
  | { deduped: boolean; job: IngestionJob }
  | { error: Error };

const ENQUEUE_MANY_CHUNK_SIZE = 100;

type StatusCountRow = { status: string; count: number };

const isJobStatus = (value: string): value is IngestionJobStatus =>
  IngestionJobStatusSchema.safeParse(value).success;

/** Folds `GROUP BY status` rows into the flat counts shape. */
function foldChildCounts(rows: StatusCountRow[]): IngestionJobChildCounts {
  const counts = { ...EMPTY_CHILD_COUNTS };
  for (const row of rows) {
    if (!isJobStatus(row.status)) continue;
    counts[row.status] = row.count;
    counts.total += row.count;
  }
  return counts;
}

type PreparedEnqueue = {
  index: number;
  workspaceId: string;
  input: IngestionJobInput;
  requestHash: string;
  maxAttempts?: number;
  runAfter?: Date;
  parentJobId?: string;
};

/**
 * Finds already-queued/running rows matching the batch's (workspaceId,
 * requestHash) pairs. One SELECT per distinct workspace in the batch —
 * in practice every caller today (the git expander) enqueues into a
 * single workspace, so this is one query.
 */
async function findExistingByKey(
  db: Db,
  prepared: PreparedEnqueue[],
): Promise<Map<string, Row>> {
  const hashesByWorkspace = new Map<string, Set<string>>();
  for (const p of prepared) {
    const set = hashesByWorkspace.get(p.workspaceId) ?? new Set<string>();
    set.add(p.requestHash);
    hashesByWorkspace.set(p.workspaceId, set);
  }

  const existingByKey = new Map<string, Row>();
  for (const [workspaceId, hashes] of hashesByWorkspace) {
    const rows = await db.query.ingestionJobs.findMany({
      where: and(
        eq(ingestionJobs.workspaceId, workspaceId),
        inArray(ingestionJobs.requestHash, [...hashes]),
        inArray(ingestionJobs.status, ["queued", "running"]),
      ),
    });
    for (const row of rows) {
      const key = `${row.workspaceId}:${row.requestHash}`;
      const current = existingByKey.get(key);
      if (!current || row.createdAt > current.createdAt) {
        existingByKey.set(key, row);
      }
    }
  }
  return existingByKey;
}

type EnqueueGroup = { id: string; group: PreparedEnqueue[] };

/** Validates + hashes each input; parse failures resolve immediately as errors. */
function prepareEnqueueInputs(
  inputs: EnqueueIngestionJobInput[],
  outcomes: EnqueueManyOutcome[],
): PreparedEnqueue[] {
  const prepared: PreparedEnqueue[] = [];
  inputs.forEach((item, index) => {
    try {
      const validated = IngestionJobInputSchema.parse(item.input);
      prepared.push({
        index,
        workspaceId: item.workspaceId,
        input: validated,
        requestHash: buildRequestHash(validated),
        maxAttempts: item.maxAttempts,
        runAfter: item.runAfter,
        parentJobId: item.parentJobId,
      });
    } catch (e) {
      outcomes[index] = { error: toError(e) };
    }
  });
  return prepared;
}

/**
 * Splits prepared items into "already exists" (outcome resolved
 * immediately) vs. winner-per-key groups still needing an insert.
 * Winner-per-key: the first prepared item for a key claims the insert;
 * later items sharing the key dedupe against it once it lands.
 */
function foldEnqueueGroups(
  prepared: PreparedEnqueue[],
  existingByKey: Map<string, Row>,
  outcomes: EnqueueManyOutcome[],
): EnqueueGroup[] {
  const groups = new Map<string, PreparedEnqueue[]>();
  for (const p of prepared) {
    const key = `${p.workspaceId}:${p.requestHash}`;
    const existing = existingByKey.get(key);
    if (existing) {
      outcomes[p.index] = { deduped: true, job: rowToIngestionJob(existing) };
      continue;
    }
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.values()].map((group) => ({
    id: crypto.randomUUID(),
    group,
  }));
}

function enqueueInsertRow({ id, group }: EnqueueGroup, now: Date) {
  const p = group[0] as PreparedEnqueue;
  return {
    id,
    workspaceId: p.workspaceId,
    kind: p.input.kind,
    status: "queued" as const,
    input: p.input,
    requestHash: p.requestHash,
    attempts: 0,
    maxAttempts: p.maxAttempts ?? 3,
    leaseReclaims: 0,
    runAfter: p.runAfter ?? now,
    resumed: false,
    warnings: [],
    claimedBy: null,
    errorCode: null,
    errorMessage: null,
    artifactId: null,
    parentJobId: p.parentJobId ?? null,
    startedAt: null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Inserts one chunk (`ENQUEUE_MANY_CHUNK_SIZE` rows) and fans the result
 * back onto `outcomes`. Each chunk is its own statement/implicit
 * transaction — deliberately *not* one transaction for the whole batch,
 * so a bad chunk fails only its own rows instead of poisoning every
 * chunk after it (a single Postgres error aborts the rest of a
 * transaction). Trades `enqueue`'s single-call atomicity for
 * partial-failure isolation, which is what the git expander needs (one
 * bad file shouldn't sink 500 others).
 */
async function insertEnqueueChunk(
  db: Db,
  batch: EnqueueGroup[],
  now: Date,
  outcomes: EnqueueManyOutcome[],
): Promise<void> {
  try {
    const rows = await db
      .insert(ingestionJobs)
      .values(batch.map((entry) => enqueueInsertRow(entry, now)))
      .returning();
    const rowById = new Map(rows.map((row) => [row.id, row]));
    for (const { id, group } of batch) {
      const row = rowById.get(id);
      if (!row) {
        const error = new Error("enqueueMany: insert returned no row for id");
        for (const p of group) outcomes[p.index] = { error };
        continue;
      }
      const job = rowToIngestionJob(row);
      group.forEach((p, i) => {
        outcomes[p.index] = { deduped: i > 0, job };
      });
    }
  } catch (e) {
    const error = toError(e);
    for (const { group } of batch) {
      for (const p of group) outcomes[p.index] = { error };
    }
  }
}

/**
 * Batch enqueue. `request_hash` has no unique constraint (see
 * `idx_ingestion_jobs_request_hash` — a lookup index, not a dedup key),
 * and the dedup predicate itself (workspace + hash + status IN
 * queued/running) isn't a plain column equality `ON CONFLICT` can
 * target. So this mirrors `enqueue`'s SELECT-before-INSERT dedup
 * instead: one dedup SELECT per distinct workspace (`findExistingByKey`),
 * folded with an in-batch dedup pass (`foldEnqueueGroups`), then chunked
 * INSERTs (`insertEnqueueChunk`). Concurrent overlapping `enqueueMany`
 * calls share the same soft dedup race `enqueue` already has (read
 * committed, no row lock) — not a regression introduced here.
 */
async function enqueueManyImpl(
  db: Db,
  inputs: EnqueueIngestionJobInput[],
): Promise<EnqueueManyOutcome[]> {
  const outcomes: EnqueueManyOutcome[] = new Array(inputs.length);
  const prepared = prepareEnqueueInputs(inputs, outcomes);
  if (prepared.length === 0) return outcomes;

  const existingByKey = await findExistingByKey(db, prepared);
  const winners = foldEnqueueGroups(prepared, existingByKey, outcomes);
  if (winners.length === 0) return outcomes;

  const now = new Date();
  for (const batch of toBatches(winners, ENQUEUE_MANY_CHUNK_SIZE)) {
    await insertEnqueueChunk(db, batch, now, outcomes);
  }
  return outcomes;
}

type SweepStaleLeasesOptions = {
  leaseWindowMs: number;
  now?: Date;
};
type SweepResult = {
  requeued: number;
  failed: number;
};

/**
 * Lease-expiry reclaim budget — deliberately more generous than the default
 * `maxAttempts` (3) for processing failures, since a reclaim can be a healthy
 * job that merely missed its heartbeat window. Bounds a genuine crash-loop.
 */
const MAX_LEASE_RECLAIMS = 5;

async function sweepStaleLeasesTx(
  tx: Tx,
  cutoff: Date,
  now: Date,
): Promise<SweepResult> {
  const stale = await tx
    .select({
      id: ingestionJobs.id,
      leaseReclaims: ingestionJobs.leaseReclaims,
    })
    .from(ingestionJobs)
    .where(
      and(
        eq(ingestionJobs.status, "running"),
        or(
          lt(ingestionJobs.lastHeartbeatAt, cutoff),
          and(
            isNull(ingestionJobs.lastHeartbeatAt),
            lt(ingestionJobs.startedAt, cutoff),
          ),
        ),
      ),
    )
    .for("update", { skipLocked: true });

  // A stale lease means the worker crashed or stalled mid-run — indistinguishable
  // from "slow but alive" at this point. So lease reclaims get their own budget
  // (MAX_LEASE_RECLAIMS) rather than consuming `attempts`, which is reserved for
  // explicit processing failures. This still bounds a true crash-loop.
  const toRequeue: string[] = [];
  const toFail: string[] = [];
  for (const row of stale) {
    if (row.leaseReclaims < MAX_LEASE_RECLAIMS) toRequeue.push(row.id);
    else toFail.push(row.id);
  }

  await requeueStaleLeases(tx, toRequeue, now);
  await failStaleLeases(tx, toFail, now);
  return { requeued: toRequeue.length, failed: toFail.length };
}

/** Reclaims lease-expired jobs back to `queued`, charging the reclaim budget. */
async function requeueStaleLeases(
  tx: Tx,
  ids: string[],
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(ingestionJobs)
    .set({
      status: "queued",
      claimedBy: null,
      startedAt: null,
      finishedAt: null,
      runAfter: now,
      // Count the reclaim, and offset the `+1` the next claimNext will apply
      // to `attempts` so a lease reclaim leaves the processing budget intact.
      leaseReclaims: sql`${ingestionJobs.leaseReclaims} + 1`,
      attempts: sql`GREATEST(${ingestionJobs.attempts} - 1, 0)`,
      errorCode: "lease_expired",
      errorMessage: "worker stopped heartbeating; reclaiming",
      updatedAt: now,
    })
    .where(inArray(ingestionJobs.id, ids));
}

/** Fails jobs that have exhausted the lease-reclaim budget. */
async function failStaleLeases(
  tx: Tx,
  ids: string[],
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(ingestionJobs)
    .set({
      status: "failed",
      claimedBy: null,
      finishedAt: now,
      errorCode: "lease_expired",
      errorMessage:
        "worker stopped heartbeating and max lease reclaims reached",
      updatedAt: now,
    })
    .where(inArray(ingestionJobs.id, ids));
}

export class IngestionJobRepository extends Repository {
  enqueue(input: EnqueueIngestionJobInput): ResultAsync<
    {
      job: IngestionJob;
      deduped: boolean;
    },
    Error
  > {
    return withValidated(
      () => IngestionJobInputSchema.parse(input.input),
      (validatedInput) =>
        tryAsync(
          this.db.transaction(async (tx) => {
            const requestHash = buildRequestHash(validatedInput);
            const existing = await tx.query.ingestionJobs.findFirst({
              where: and(
                eq(ingestionJobs.workspaceId, input.workspaceId),
                eq(ingestionJobs.requestHash, requestHash),
                inArray(ingestionJobs.status, ["queued", "running"]),
              ),
              orderBy: (table, { desc: descOrder }) => [
                descOrder(table.createdAt),
              ],
            });
            if (existing) {
              return { job: rowToIngestionJob(existing), deduped: true };
            }
            const [insertedRow] = await tx
              .insert(ingestionJobs)
              .values({
                id: crypto.randomUUID(),
                workspaceId: input.workspaceId,
                kind: validatedInput.kind,
                status: "queued",
                input: validatedInput,
                requestHash,
                attempts: 0,
                maxAttempts: input.maxAttempts ?? 3,
                leaseReclaims: 0,
                runAfter: input.runAfter ?? new Date(),
                resumed: false,
                warnings: [],
                claimedBy: null,
                errorCode: null,
                errorMessage: null,
                artifactId: null,
                startedAt: null,
                finishedAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
              })
              .returning();
            if (!insertedRow) {
              throw new Error("enqueue: insert returned no rows");
            }
            return { job: rowToIngestionJob(insertedRow), deduped: false };
          }),
        ),
    );
  }

  /**
   * Chunked multi-row enqueue — see `enqueueManyImpl` for the dedup
   * mechanism and chunking rationale. Never rejects on a per-item basis;
   * each input's outcome (inserted, deduped, or errored) is positional
   * in the returned array. Only a failure before any chunk runs (e.g.
   * the dedup SELECT itself throwing) surfaces as an `Err` for the
   * whole call.
   */
  enqueueMany(
    inputs: EnqueueIngestionJobInput[],
  ): ResultAsync<EnqueueManyOutcome[], Error> {
    return tryAsync(enqueueManyImpl(this.db, inputs));
  }

  /**
   * Per-status rollup of the children an expander fanned out to. One
   * `GROUP BY status` (served by `idx_ingestion_jobs_parent_status`)
   * rather than N per-child lookups — a 215-file zip polled every second
   * must stay one cheap query.
   */
  countChildren(
    parentJobId: string,
    workspaceId: string,
  ): ResultAsync<IngestionJobChildCounts, Error> {
    return tryAsync(
      this.db
        .select({
          status: ingestionJobs.status,
          count: sql<number>`count(*)::int`,
        })
        .from(ingestionJobs)
        .where(
          and(
            eq(ingestionJobs.parentJobId, parentJobId),
            eq(ingestionJobs.workspaceId, workspaceId),
          ),
        )
        .groupBy(ingestionJobs.status)
        .then(foldChildCounts),
    );
  }

  findById(
    jobId: string,
    workspaceId: string,
  ): ResultAsync<IngestionJob | null, Error> {
    return tryAsync(
      this.db.query.ingestionJobs.findFirst({
        where: and(
          eq(ingestionJobs.id, jobId),
          eq(ingestionJobs.workspaceId, workspaceId),
        ),
      }),
    ).andThen((row) =>
      !row ? ok<IngestionJob | null, Error>(null) : ok(rowToIngestionJob(row)),
    );
  }

  /** Latest succeeded ingestion job for an artifact — drives duration on the detail page. */
  findLatestSucceededByArtifact(
    workspaceId: string,
    artifactId: string,
  ): ResultAsync<IngestionJob | null, Error> {
    return tryAsync(
      this.db.query.ingestionJobs.findFirst({
        where: and(
          eq(ingestionJobs.workspaceId, workspaceId),
          eq(ingestionJobs.artifactId, artifactId),
          eq(ingestionJobs.status, "succeeded"),
        ),
        orderBy: [desc(ingestionJobs.finishedAt)],
      }),
    ).andThen((row) =>
      !row ? ok<IngestionJob | null, Error>(null) : ok(rowToIngestionJob(row)),
    );
  }

  /**
   * Other queued jobs for the same profile that run before this job in sort
   * order (`runAfter` asc, then `createdAt` asc), matching how work is
   * serialized per profile for UX ("jobs ahead of yours").
   */
  countQueuedJobsAhead(
    jobId: string,
    workspaceId: string,
  ): ResultAsync<number, Error> {
    return this.findById(jobId, workspaceId).andThen((job) =>
      job?.status !== "queued"
        ? ok(0)
        : tryAsync(
            this.db
              .select({ c: sql<number>`count(*)::int` })
              .from(ingestionJobs)
              .where(
                and(
                  eq(ingestionJobs.workspaceId, workspaceId),
                  eq(ingestionJobs.status, "queued"),
                  ne(ingestionJobs.id, jobId),
                  or(
                    lt(ingestionJobs.runAfter, job.runAfter),
                    and(
                      eq(ingestionJobs.runAfter, job.runAfter),
                      lt(ingestionJobs.createdAt, job.createdAt),
                    ),
                  ),
                ),
              )
              .then((rows) => rows[0]?.c ?? 0),
          ),
    );
  }

  listForWorkspace(
    workspaceId: string,
    limit = 20,
  ): ResultAsync<IngestionJob[], Error> {
    return tryAsync(
      this.db.query.ingestionJobs.findMany({
        where: eq(ingestionJobs.workspaceId, workspaceId),
        orderBy: [desc(ingestionJobs.createdAt)],
        limit: Math.max(1, Math.min(limit, 200)),
      }),
    ).map((rows) => rows.map(rowToIngestionJob));
  }

  /**
   * In-flight jobs across workspaces — powers the dashboard floating shelf
   * so agent `artifact_ingest*` (and form/batch enqueue) surface the same
   * long-running toast regardless of which workspace owns the job.
   */
  listActive(limit = 25): ResultAsync<IngestionJob[], Error> {
    return tryAsync(
      this.db.query.ingestionJobs.findMany({
        where: inArray(ingestionJobs.status, ["queued", "running"]),
        orderBy: [desc(ingestionJobs.createdAt)],
        limit: Math.max(1, Math.min(limit, 200)),
      }),
    ).map((rows) => rows.map(rowToIngestionJob));
  }

  /**
   * Atomically picks the next eligible queued job and flips it to
   * `running`. `FOR UPDATE SKIP LOCKED` lets multiple workers run
   * concurrently — each row a worker locks is invisible to the others
   * for the duration of its transaction.
   *
   * Two statements inside one transaction: SELECT FOR UPDATE SKIP
   * LOCKED to acquire a candidate row, then UPDATE to flip it. A
   * single-statement form (`UPDATE ... WHERE id = (SELECT ...
   * FOR UPDATE ...)`) would cut a round-trip but tripped over
   * drizzle's Date serialization when binding the runAfter cutoff
   * inside the inline `sql` template. Two statements is correct and
   * cheap; revisit if claim throughput becomes a bottleneck.
   *
   * Sets `last_heartbeat_at` so the reaper can later distinguish a
   * crashed-mid-job from a healthy in-flight one.
   */
  claimNext(
    workerId: string,
    now = new Date(),
  ): ResultAsync<IngestionJob | null, Error> {
    return tryAsync(
      this.db.transaction(async (tx) => {
        const candidate = await tx
          .select({ id: ingestionJobs.id })
          .from(ingestionJobs)
          .where(
            and(
              eq(ingestionJobs.status, "queued"),
              lte(ingestionJobs.runAfter, now),
            ),
          )
          .orderBy(ingestionJobs.runAfter, ingestionJobs.createdAt)
          .limit(1)
          .for("update", { skipLocked: true });
        const id = candidate[0]?.id;
        if (!id) return null;
        const [updatedRow] = await tx
          .update(ingestionJobs)
          .set({
            status: "running",
            attempts: sql`${ingestionJobs.attempts} + 1`,
            claimedBy: workerId,
            startedAt: now,
            finishedAt: null,
            lastHeartbeatAt: now,
            updatedAt: now,
          })
          .where(eq(ingestionJobs.id, id))
          .returning();

        return !updatedRow ? null : rowToIngestionJob(updatedRow);
      }),
    );
  }

  /**
   * Updates `last_heartbeat_at = now()` for a single in-flight job.
   * Called from the worker every ~30s while a job is being processed
   * so the reaper can distinguish "alive but slow" from "crashed".
   *
   * No-op safe: if the job has been moved off `running` (succeeded /
   * failed / canceled / reaped concurrently), the WHERE clause matches
   * zero rows and we return Ok. Loud failure isn't useful here — the
   * heartbeat is best-effort.
   */
  heartbeat(
    jobId: string,
    metadata?: WorkerHeartbeatMetadata,
    now = new Date(),
  ): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set({
          lastHeartbeatAt: now,
          updatedAt: now,
          ...(metadata ? { heartbeatMetadata: metadata } : {}),
        })
        .where(whereRunningJob(jobId))
        .then(() => undefined),
    );
  }

  /**
   * Reclaims jobs whose worker died mid-flight. A job is "stale" if
   * status='running' AND last_heartbeat_at < now - leaseWindow (or is
   * NULL — older rows from before this column existed).
   *
   * For each stale job:
   *   - attempts < maxAttempts → reschedule back to 'queued' so another
   *     worker picks it up; the failure is recorded in error_message.
   *   - attempts >= maxAttempts → mark 'failed' with code='lease_expired'
   *     so the dashboard surfaces it instead of looping forever.
   *
   * Returns the counts so the caller can log meaningful sweep activity.
   */
  sweepStaleLeases(
    opts: SweepStaleLeasesOptions,
  ): ResultAsync<SweepResult, Error> {
    const now = opts.now ?? new Date();
    const cutoff = new Date(now.getTime() - opts.leaseWindowMs);
    return tryAsync(
      this.db.transaction((tx) => sweepStaleLeasesTx(tx, cutoff, now)),
    );
  }

  /**
   * Sets `artifact_id` on a running job as soon as the artifact has
   * been created in `ingestion-service.ingest`. Done mid-flight (not at
   * `markSucceeded`) so the dashboard's progress query can find chunks
   * for the artifact while later phases (embedding, graph extraction)
   * are still running. Idempotent — safe to call repeatedly.
   */
  attachArtifact(jobId: string, artifactId: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set({ artifactId, updatedAt: new Date() })
        .where(whereRunningJob(jobId))
        .then(() => undefined),
    );
  }

  markSucceeded(
    jobId: string,
    artifactId: string,
    resumed: boolean,
    warnings: IngestionWarning[],
  ): ResultAsync<boolean, Error> {
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set({
          status: "succeeded",
          artifactId,
          resumed,
          warnings,
          errorCode: null,
          errorMessage: null,
          claimedBy: null,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(whereRunningJob(jobId))
        .returning({ id: ingestionJobs.id })
        .then(hasAffectedRows),
    );
  }

  /**
   * Marks an expander job (e.g. `git`) succeeded without an artifact of
   * its own — its work was enqueuing `childCount` child jobs. Recorded in
   * `heartbeatMetadata` for observability; `artifactId` stays null.
   * `warnings` carries per-file enqueue failures and `maxFiles`
   * truncation, same shape/read path as `markSucceeded`'s warnings.
   */
  markExpanded(
    jobId: string,
    childCount: number,
    warnings: IngestionWarning[] = [],
  ): ResultAsync<boolean, Error> {
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set({
          status: "succeeded",
          artifactId: null,
          errorCode: null,
          errorMessage: null,
          claimedBy: null,
          warnings,
          heartbeatMetadata: { completedChunks: childCount },
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(whereRunningJob(jobId))
        .returning({ id: ingestionJobs.id })
        .then(hasAffectedRows),
    );
  }

  markFailed(
    jobId: string,
    errorCode: string,
    errorMessage: string,
  ): ResultAsync<boolean, Error> {
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set({
          status: "failed",
          errorCode,
          errorMessage,
          claimedBy: null,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(whereRunningJob(jobId))
        .returning({ id: ingestionJobs.id })
        .then(hasAffectedRows),
    );
  }

  markCanceled(jobId: string, errorMessage: string): ResultAsync<void, Error> {
    const now = new Date();
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set(canceledUpdatePayload(errorMessage, now))
        .where(eq(ingestionJobs.id, jobId))
        .then(() => undefined),
    );
  }

  cancel(
    jobId: string,
    workspaceId: string,
    errorMessage = "Canceled by user",
  ): ResultAsync<IngestionJob | null, Error> {
    return tryAsync(
      this.db.transaction(async (tx) => {
        const existing = await tx.query.ingestionJobs.findFirst({
          where: and(
            eq(ingestionJobs.id, jobId),
            eq(ingestionJobs.workspaceId, workspaceId),
          ),
        });
        if (!existing) return null;
        if (existing.status !== "queued" && existing.status !== "running") {
          return rowToIngestionJob(existing);
        }
        const now = new Date();
        const [updatedRow] = await tx
          .update(ingestionJobs)
          .set(canceledUpdatePayload(errorMessage, now))
          .where(
            and(
              eq(ingestionJobs.id, jobId),
              eq(ingestionJobs.workspaceId, workspaceId),
              inArray(ingestionJobs.status, ["queued", "running"]),
            ),
          )
          .returning();

        return updatedRow
          ? rowToIngestionJob(updatedRow)
          : rowToIngestionJob(existing);
      }),
    );
  }

  reschedule(
    jobId: string,
    runAfter: Date,
    errorCode: string,
    errorMessage: string,
  ): ResultAsync<boolean, Error> {
    return tryAsync(
      this.db
        .update(ingestionJobs)
        .set({
          status: "queued",
          runAfter,
          errorCode,
          errorMessage,
          claimedBy: null,
          startedAt: null,
          finishedAt: null,
          updatedAt: new Date(),
        })
        .where(whereRunningJob(jobId))
        .returning({ id: ingestionJobs.id })
        .then(hasAffectedRows),
    );
  }
}
