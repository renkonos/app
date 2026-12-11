import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { isOk } from "@onrails/result";
import { ArtifactSchema } from "@renkonos/core";
import { getSql } from "../index";
import { ArtifactRepository } from "../repositories/artifact";
import { IngestionJobRepository } from "../repositories/ingestion-job";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

// Hooks live at module scope (rather than nested per-describe) so both
// describe blocks below share one setup/teardown pair and one workspace
// fixture per test, instead of duplicating the boilerplate.
const repo = new IngestionJobRepository();
const artifactRepo = new ArtifactRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

// claimNext is global (no workspaceId filter — correct for production
// since one worker pool serves all workspaces). For test isolation
// we wipe ingestion_jobs between cases so claim-ordering assertions
// are deterministic.
let workspaceId = "";
beforeEach(async () => {
  workspaceId = await createTestWorkspace("job-repo");
  await getSql()`DELETE FROM ingestion_jobs`;
});

describe("IngestionJobRepository", () => {
  test("enqueue returns the same job for an identical in-flight request", async () => {
    const input = {
      kind: "web" as const,
      url: "https://example.com/article",
      extractGraph: false,
    };

    const first = await repo.enqueue({ workspaceId, input });
    expect(isOk(first)).toBe(true);
    if (!isOk(first)) return;
    expect(first.value.deduped).toBe(false);

    const second = await repo.enqueue({ workspaceId, input });
    expect(isOk(second)).toBe(true);
    if (!isOk(second)) return;
    expect(second.value.deduped).toBe(true);
    expect(second.value.job.id).toBe(first.value.job.id);
  });

  test("dedup is keyed on the canonicalized input — order-insensitive", async () => {
    // Same content, options reordered. stableNormalize sorts keys, so
    // both produce the same hash.
    const a = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/x",
        extractGraph: true,
        chunkSize: 500,
      },
    });
    const b = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        chunkSize: 500,
        extractGraph: true,
        url: "https://example.com/x",
      },
    });
    expect(isOk(a) && isOk(b)).toBe(true);
    if (!(isOk(a) && isOk(b))) return;
    expect(b.value.deduped).toBe(true);
    expect(b.value.job.id).toBe(a.value.job.id);
  });

  test("claimNext flips queued -> running, fills started_at + heartbeat", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/claim",
        extractGraph: false,
      },
    });
    expect(isOk(enq)).toBe(true);
    if (!isOk(enq)) return;

    const claimed = await repo.claimNext("worker-A");
    expect(isOk(claimed)).toBe(true);
    if (!isOk(claimed)) return;
    expect(claimed.value).not.toBeNull();
    if (!claimed.value) return;

    expect(claimed.value.id).toBe(enq.value.job.id);
    expect(claimed.value.status).toBe("running");
    expect(claimed.value.attempts).toBe(1);
    expect(claimed.value.claimedBy).toBe("worker-A");
    expect(claimed.value.startedAt).toBeInstanceOf(Date);
    expect(claimed.value.lastHeartbeatAt).toBeInstanceOf(Date);
  });

  test("two concurrent claimNext calls return distinct rows", async () => {
    // Two queued jobs, two workers racing. SKIP LOCKED guarantees they
    // don't claim the same row. We don't assert ordering — only that
    // each worker gets a different row (or at most one gets null if
    // the second claim happens to lose to a fast first commit).
    const a = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/race-a",
        extractGraph: false,
      },
    });
    const b = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/race-b",
        extractGraph: false,
      },
    });
    expect(isOk(a) && isOk(b)).toBe(true);

    const [c1, c2] = await Promise.all([
      repo.claimNext("worker-1"),
      repo.claimNext("worker-2"),
    ]);
    expect(isOk(c1) && isOk(c2)).toBe(true);
    if (!(isOk(c1) && isOk(c2))) return;
    const ids = [c1.value?.id, c2.value?.id].filter(
      (id): id is string => typeof id === "string",
    );
    expect(new Set(ids).size).toBe(ids.length); // no duplicates
    expect(ids.length).toBeGreaterThanOrEqual(1);
  });

  test("heartbeat updates last_heartbeat_at without changing status", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/hb",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const claimed = await repo.claimNext("worker-hb");
    if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");

    const before = claimed.value.lastHeartbeatAt;
    expect(before).toBeInstanceOf(Date);

    // Wait briefly so the new timestamp is observably later.
    await Bun.sleep(15);

    const hb = await repo.heartbeat(claimed.value.id);
    expect(isOk(hb)).toBe(true);

    const after = await repo.findById(claimed.value.id, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.status).toBe("running");
    expect(after.value.lastHeartbeatAt).toBeInstanceOf(Date);
    if (before && after.value.lastHeartbeatAt) {
      expect(after.value.lastHeartbeatAt.getTime()).toBeGreaterThan(
        before.getTime(),
      );
    }
  });

  test("sweepStaleLeases requeues running jobs whose heartbeat went stale", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/sweep-requeue",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const claimed = await repo.claimNext("worker-dies");
    if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");
    expect(claimed.value.attempts).toBe(1);

    // Pretend a long lease window has elapsed since the worker died:
    // pass leaseWindowMs that's already exceeded by 1ms.
    const sweepNow = new Date(Date.now() + 60_000);
    const result = await repo.sweepStaleLeases({
      leaseWindowMs: 1,
      now: sweepNow,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.requeued).toBe(1);
    expect(result.value.failed).toBe(0);

    const after = await repo.findById(claimed.value.id, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.status).toBe("queued");
    expect(after.value.claimedBy).toBeNull();
    expect(after.value.errorCode).toBe("lease_expired");
    // The reclaim is counted separately and offsets `attempts`, so a missed
    // heartbeat does not burn the processing-failure budget.
    expect(after.value.leaseReclaims).toBe(1);
    expect(after.value.attempts).toBe(0);
  });

  test("sweepStaleLeases reclaims up to its budget without burning attempts, then fails", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/sweep-fail",
        extractGraph: false,
      },
      // Tiny processing budget: proves lease reclaims use their own, larger
      // budget rather than this one.
      maxAttempts: 1,
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const jobId = enq.value.job.id;

    // Monotonic clock so each re-claim sees the requeued job (runAfter is set
    // to the prior sweep's clock) and each sweep sees an expired lease.
    let clock = Date.now();
    const tick = () => {
      clock += 60_000;
      return new Date(clock);
    };

    // MAX_LEASE_RECLAIMS (5) reclaims: each cycle re-claims then sweeps.
    for (let i = 1; i <= 5; i++) {
      const claimed = await repo.claimNext(`worker-slow-${i}`, tick());
      if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");
      const result = await repo.sweepStaleLeases({
        leaseWindowMs: 1,
        now: tick(),
      });
      if (!isOk(result)) throw new Error("sweep failed");
      expect(result.value.requeued).toBe(1);
      expect(result.value.failed).toBe(0);

      const after = await repo.findById(jobId, workspaceId);
      if (!isOk(after) || !after.value) throw new Error("find failed");
      expect(after.value.status).toBe("queued");
      expect(after.value.leaseReclaims).toBe(i);
      // attempts never climbs despite maxAttempts:1 — reclaims don't burn it.
      expect(after.value.attempts).toBeLessThanOrEqual(1);
    }

    // One more reclaim would exceed the budget → the job is failed instead.
    const finalClaim = await repo.claimNext("worker-slow-final", tick());
    if (!isOk(finalClaim) || !finalClaim.value) throw new Error("claim failed");
    const result = await repo.sweepStaleLeases({
      leaseWindowMs: 1,
      now: tick(),
    });
    if (!isOk(result)) throw new Error("sweep failed");
    expect(result.value.failed).toBe(1);

    const after = await repo.findById(jobId, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.status).toBe("failed");
    expect(after.value.errorCode).toBe("lease_expired");
  });

  test("cancel flips queued jobs to canceled", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/cancel-queued",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");

    const canceled = await repo.cancel(enq.value.job.id, workspaceId);
    expect(isOk(canceled)).toBe(true);
    if (!isOk(canceled) || !canceled.value) return;
    expect(canceled.value.status).toBe("canceled");
    expect(canceled.value.errorCode).toBe("canceled");
  });

  test("cancel flips running jobs to canceled", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/cancel-running",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const claimed = await repo.claimNext("worker-cancel");
    if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");

    const canceled = await repo.cancel(claimed.value.id, workspaceId);
    expect(isOk(canceled)).toBe(true);
    if (!isOk(canceled) || !canceled.value) return;
    expect(canceled.value.status).toBe("canceled");
  });
});

describe("IngestionJobRepository lease + guard edge cases", () => {
  test("claimNext claims exactly one job when several are queued", async () => {
    const urls = [
      "https://example.com/multi-a",
      "https://example.com/multi-b",
      "https://example.com/multi-c",
    ];
    const enqueued = await Promise.all(
      urls.map((url) =>
        repo.enqueue({
          workspaceId,
          input: { kind: "web", url, extractGraph: false },
        }),
      ),
    );
    expect(enqueued.every(isOk)).toBe(true);

    const claimed = await repo.claimNext("worker-multi");
    expect(isOk(claimed)).toBe(true);
    if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");
    expect(claimed.value.status).toBe("running");
    expect(claimed.value.attempts).toBe(1);

    const claimedIds = new Set(
      enqueued
        .filter(isOk)
        .map((r) => r.value.job.id)
        .filter((id) => id === claimed.value?.id),
    );
    expect(claimedIds.size).toBe(1);

    // The other two rows must remain untouched — still queued, attempts 0.
    for (const r of enqueued) {
      if (!isOk(r) || r.value.job.id === claimed.value.id) continue;
      const row = await repo.findById(r.value.job.id, workspaceId);
      if (!isOk(row) || !row.value) throw new Error("find failed");
      expect(row.value.status).toBe("queued");
      expect(row.value.attempts).toBe(0);
    }
  });

  test("a second immediate claimNext claims a different queued job when one remains", async () => {
    const a = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/sequential-a",
        extractGraph: false,
      },
    });
    const b = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/sequential-b",
        extractGraph: false,
      },
    });
    expect(isOk(a) && isOk(b)).toBe(true);
    if (!(isOk(a) && isOk(b))) return;

    const first = await repo.claimNext("worker-seq-1");
    expect(isOk(first)).toBe(true);
    if (!isOk(first) || !first.value) throw new Error("claim failed");

    const second = await repo.claimNext("worker-seq-2");
    expect(isOk(second)).toBe(true);
    if (!isOk(second) || !second.value) throw new Error("claim failed");

    // Not the same row as the first claim — no double-claim.
    expect(second.value.id).not.toBe(first.value.id);
    expect(new Set([a.value.job.id, b.value.job.id]).has(first.value.id)).toBe(
      true,
    );
    expect(new Set([a.value.job.id, b.value.job.id]).has(second.value.id)).toBe(
      true,
    );
    expect(second.value.status).toBe("running");
    expect(second.value.attempts).toBe(1);

    // Nothing left to claim now.
    const third = await repo.claimNext("worker-seq-3");
    expect(isOk(third)).toBe(true);
    if (!isOk(third)) return;
    expect(third.value).toBeNull();
  });

  test("a second claimNext call does not double-claim an already-running job", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/no-double-claim",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");

    const first = await repo.claimNext("worker-first");
    expect(isOk(first)).toBe(true);
    if (!isOk(first) || !first.value) throw new Error("claim failed");
    expect(first.value.id).toBe(enq.value.job.id);

    // No other queued jobs exist, so a second claim must come back empty
    // rather than re-claiming the row `first` already owns.
    const second = await repo.claimNext("worker-second");
    expect(isOk(second)).toBe(true);
    if (!isOk(second)) return;
    expect(second.value).toBeNull();

    const after = await repo.findById(enq.value.job.id, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.claimedBy).toBe("worker-first");
    expect(after.value.attempts).toBe(1);
  });

  test("markSucceeded is a no-op guard on a non-running job", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/mark-succeeded-guard",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const jobId = enq.value.job.id;

    // Job is still "queued" (never claimed) — the `whereRunningJob` guard
    // must reject the transition rather than succeeding on a job no
    // worker actually owns.
    const result = await repo.markSucceeded(
      jobId,
      crypto.randomUUID(),
      false,
      [],
    );
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value).toBe(false);

    const after = await repo.findById(jobId, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.status).toBe("queued");
    expect(after.value.artifactId).toBeNull();
  });

  test("markSucceeded is a no-op guard on an already-succeeded job", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "web",
        url: "https://example.com/mark-succeeded-guard-repeat",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const jobId = enq.value.job.id;

    const claimed = await repo.claimNext("worker-guard-repeat");
    if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");

    // artifact_id is FK-constrained to a real artifacts row.
    const firstArtifactId = crypto.randomUUID();
    const firstArtifact = await artifactRepo.create(
      ArtifactSchema.parse({
        id: firstArtifactId,
        workspaceId,
        type: "text",
        title: "First artifact",
        content: "first",
        contentHash: "hash-first",
      }),
    );
    if (!isOk(firstArtifact)) throw new Error("artifact create failed");

    const first = await repo.markSucceeded(jobId, firstArtifactId, false, []);
    expect(isOk(first)).toBe(true);
    if (!isOk(first)) return;
    expect(first.value).toBe(true);

    // Job is now "succeeded", not "running" — a second call must be
    // rejected by the guard rather than overwriting the recorded artifact.
    const secondArtifactId = crypto.randomUUID();
    const secondArtifact = await artifactRepo.create(
      ArtifactSchema.parse({
        id: secondArtifactId,
        workspaceId,
        type: "text",
        title: "Second artifact",
        content: "second",
        contentHash: "hash-second",
      }),
    );
    if (!isOk(secondArtifact)) throw new Error("artifact create failed");

    const second = await repo.markSucceeded(jobId, secondArtifactId, false, []);
    expect(isOk(second)).toBe(true);
    if (!isOk(second)) return;
    expect(second.value).toBe(false);

    const after = await repo.findById(jobId, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.status).toBe("succeeded");
    expect(after.value.artifactId).toBe(firstArtifactId);
  });
});

/** Counts real `INSERT INTO ingestion_jobs` statements the driver executes, by wrapping `SQL.unsafe` (drizzle's bun-sql session calls `client.unsafe(query, params)` for every statement). Always `restore()` — the client is a process-wide singleton shared by the whole suite. */
function countIngestionJobInserts() {
  const client = getSql();
  const original = client.unsafe.bind(client);
  let count = 0;
  client.unsafe = ((query: string, ...rest: unknown[]) => {
    if (/^\s*insert into "?ingestion_jobs"?/i.test(query)) count += 1;
    // biome-ignore lint/suspicious/noExplicitAny: forwarding unsafe()'s variadic overloads
    return (original as any)(query, ...rest);
  }) as typeof client.unsafe;
  return {
    count: () => count,
    restore: () => {
      client.unsafe = original;
    },
  };
}

const textInputFor = (i: number) => ({
  kind: "text" as const,
  title: `git-batch-${i}`,
  type: "code",
  content: `content for file ${i}`,
  metadata: { i },
  extractGraph: false,
});

describe("IngestionJobRepository.enqueueMany", () => {
  test("500 unique inputs create 500 jobs via <=6 insert statements", async () => {
    const inputs = Array.from({ length: 500 }, (_, i) => ({
      workspaceId,
      input: textInputFor(i),
    }));

    const counter = countIngestionJobInserts();
    let result: Awaited<ReturnType<typeof repo.enqueueMany>>;
    try {
      result = await repo.enqueueMany(inputs);
    } finally {
      counter.restore();
    }

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.length).toBe(500);
    expect(result.value.every((o) => "job" in o && !o.deduped)).toBe(true);
    // 100-row chunks -> 5 statements for 500 unique rows; allow margin.
    expect(counter.count()).toBeGreaterThan(0);
    expect(counter.count()).toBeLessThanOrEqual(6);

    const rows =
      await getSql()`SELECT count(*)::int AS c FROM ingestion_jobs WHERE workspace_id = ${workspaceId}`;
    expect(rows[0]?.c).toBe(500);
  });

  test("dedupes duplicate requestHashes within the batch and against an existing row", async () => {
    const existing = await repo.enqueue({
      workspaceId,
      input: textInputFor(0),
    });
    if (!isOk(existing)) throw new Error("seed enqueue failed");

    const inputs = [
      { workspaceId, input: textInputFor(0) }, // dupes the pre-existing row
      { workspaceId, input: textInputFor(1) }, // fresh
      { workspaceId, input: textInputFor(1) }, // dupes the in-batch fresh one
      { workspaceId, input: textInputFor(2) }, // fresh
    ];

    const result = await repo.enqueueMany(inputs);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const outcomes = result.value;
    expect(outcomes.length).toBe(4);

    const jobIds = outcomes.map((o) => ("job" in o ? o.job.id : null));
    expect(jobIds[0]).toBe(existing.value.job.id);
    expect(outcomes[0]).toMatchObject({ deduped: true });
    expect(outcomes[2]).toMatchObject({ deduped: true });
    expect(jobIds[1]).toBe(jobIds[2]);
    expect(jobIds[1]).not.toBe(existing.value.job.id);
    expect(jobIds[3]).not.toBe(jobIds[1]);

    // No duplicate jobs actually landed in the table.
    const rows =
      await getSql()`SELECT count(*)::int AS c FROM ingestion_jobs WHERE workspace_id = ${workspaceId}`;
    expect(rows[0]?.c).toBe(3);
  });

  test("children carry parentJobId and roll up per status via countChildren", async () => {
    const parent = await repo.enqueue({
      workspaceId,
      input: {
        kind: "zip",
        uploadPath: "/tmp/archive.zip",
        filename: "archive.zip",
        byteSize: 1024,
        extractGraph: false,
      },
    });
    if (!isOk(parent)) throw new Error("parent enqueue failed");
    const parentId = parent.value.job.id;

    const children = await repo.enqueueMany(
      Array.from({ length: 4 }, (_, i) => ({
        workspaceId,
        input: textInputFor(100 + i),
        parentJobId: parentId,
      })),
    );
    if (!isOk(children)) throw new Error("child enqueue failed");
    const childIds = children.value.flatMap((o) =>
      "job" in o ? [o.job.id] : [],
    );
    expect(childIds.length).toBe(4);

    const beforeAny = await repo.countChildren(parentId, workspaceId);
    if (!isOk(beforeAny)) throw new Error("countChildren failed");
    expect(beforeAny.value).toEqual({
      total: 4,
      queued: 4,
      running: 0,
      succeeded: 0,
      failed: 0,
      canceled: 0,
    });

    // Drive three children to distinct terminal-ish states.
    await getSql()`UPDATE ingestion_jobs SET status = 'running' WHERE id = ${childIds[0]}`;
    await getSql()`UPDATE ingestion_jobs SET status = 'succeeded' WHERE id = ${childIds[1]}`;
    await getSql()`UPDATE ingestion_jobs SET status = 'failed' WHERE id = ${childIds[2]}`;

    const mixed = await repo.countChildren(parentId, workspaceId);
    if (!isOk(mixed)) throw new Error("countChildren failed");
    expect(mixed.value).toEqual({
      total: 4,
      queued: 1,
      running: 1,
      succeeded: 1,
      failed: 1,
      canceled: 0,
    });

    // The expander itself is not one of its own children.
    const parentRow = await repo.findById(parentId, workspaceId);
    if (!isOk(parentRow) || !parentRow.value) throw new Error("find failed");
    expect(parentRow.value.parentJobId).toBeNull();

    // A job with no fan-out reports an empty rollup rather than erroring.
    const childless = await repo.countChildren(
      childIds[0] as string,
      workspaceId,
    );
    if (!isOk(childless)) throw new Error("countChildren failed");
    expect(childless.value.total).toBe(0);
  });

  test("countChildren is workspace-scoped", async () => {
    const otherWorkspaceId = await createTestWorkspace("job-repo-other");
    const parent = await repo.enqueue({
      workspaceId,
      input: {
        kind: "zip",
        uploadPath: "/tmp/a.zip",
        filename: "a.zip",
        byteSize: 512,
        extractGraph: false,
      },
    });
    if (!isOk(parent)) throw new Error("parent enqueue failed");
    const enqueued = await repo.enqueueMany([
      {
        workspaceId,
        input: textInputFor(200),
        parentJobId: parent.value.job.id,
      },
    ]);
    if (!isOk(enqueued)) throw new Error("child enqueue failed");

    const counts = await repo.countChildren(
      parent.value.job.id,
      otherWorkspaceId,
    );
    if (!isOk(counts)) throw new Error("countChildren failed");
    expect(counts.value.total).toBe(0);
  });

  test("maxFiles-truncation-style warning persisted via markExpanded is visible through findById", async () => {
    const enq = await repo.enqueue({
      workspaceId,
      input: {
        kind: "git",
        repoUrl: "https://github.com/owner/repo",
        extractGraph: false,
      },
    });
    if (!isOk(enq)) throw new Error("enqueue failed");
    const claimed = await repo.claimNext("worker-git-expander");
    if (!isOk(claimed) || !claimed.value) throw new Error("claim failed");

    const truncationWarning = {
      code: "git_expander_truncated" as const,
      message:
        "repo has 10 matching file(s); only 2 were ingested (maxFiles cap)",
      matched: 10,
      collected: 2,
    };
    const marked = await repo.markExpanded(claimed.value.id, 2, [
      truncationWarning,
    ]);
    expect(isOk(marked)).toBe(true);
    if (!isOk(marked)) return;
    expect(marked.value).toBe(true);

    const after = await repo.findById(claimed.value.id, workspaceId);
    if (!isOk(after) || !after.value) throw new Error("find failed");
    expect(after.value.status).toBe("succeeded");
    expect(after.value.warnings).toEqual([truncationWarning]);
  });
});
