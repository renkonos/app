import { describe, expect, test } from "bun:test";
import { errAsync, okAsync } from "@onrails/result";
import type {
  GitIngestionJobInput,
  IngestionJob,
  IngestionWarning,
} from "@renkonos/core";
import type {
  EnqueueManyOutcome,
  IngestionJobEventRepository,
  IngestionJobRepository,
} from "@renkonos/storage";
import type { ClonedFile, CloneResult } from "./git-repo-clone";
import { IngestionJobWorker } from "./job-worker";

/**
 * `#processGitExpander` (packages/ingestion/job-worker.ts) is the only
 * consumer of `enqueueMany` today. These tests pin its contract:
 *  - batch-enqueues one `text` child per cloned file via `enqueueMany`
 *    (not N calls to `enqueue`)
 *  - per-file enqueue failures become a `git_expander_enqueue_failed`
 *    warning on the parent job, not a fatal expander error
 *  - `maxFiles` truncation becomes a `git_expander_truncated` warning
 *
 * `cloneAndCollect` shells out to `git`, so tests inject a stub via the
 * worker's `cloneAndCollect` ctor option rather than `mock.module`, which
 * replaces the module process-wide (bun runs every spec file in one
 * process) and would leak into git-repo-clone.spec.ts's real-impl tests.
 */

let cloneResult: CloneResult = {
  owner: "owner",
  repo: "repo",
  ref: "main",
  files: [],
  matched: 0,
  truncated: false,
  committedAt: null,
};

const stubCloneAndCollect = () => okAsync(cloneResult);

const makeFiles = (n: number): ClonedFile[] =>
  Array.from({ length: n }, (_, i) => ({
    path: `src/file-${i}.ts`,
    content: `content ${i}`,
  }));

function makeGitJob(overrides: Partial<IngestionJob> = {}): IngestionJob {
  const now = new Date();
  const input: GitIngestionJobInput = {
    kind: "git",
    repoUrl: "https://github.com/owner/repo",
    extractGraph: false,
  };
  return {
    id: "job-git-1",
    workspaceId: "00000000-0000-4000-8000-000000000099",
    kind: "git",
    status: "running",
    input,
    requestHash: "stub",
    artifactId: null,
    parentJobId: null,
    resumed: false,
    warnings: [],
    errorCode: null,
    errorMessage: null,
    attempts: 1,
    maxAttempts: 3,
    leaseReclaims: 0,
    runAfter: now,
    claimedBy: "worker-test",
    startedAt: now,
    finishedAt: null,
    lastHeartbeatAt: now,
    heartbeatMetadata: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

type MarkExpandedCall = {
  jobId: string;
  childCount: number;
  warnings: IngestionWarning[];
};

function makeStubRepo(
  job: IngestionJob,
  enqueueManyResult: (
    inputs: unknown[],
  ) => ReturnType<IngestionJobRepository["enqueueMany"]>,
  markExpandedCalls: MarkExpandedCall[],
): IngestionJobRepository {
  const queue = [job];
  const stub = {
    claimNext: () => okAsync(queue.shift() ?? null),
    heartbeat: () => okAsync(undefined),
    sweepStaleLeases: () => okAsync({ requeued: 0, failed: 0 }),
    enqueueMany: (inputs: unknown[]) => enqueueManyResult(inputs),
    markExpanded: (
      jobId: string,
      childCount: number,
      warnings: IngestionWarning[] = [],
    ) => {
      markExpandedCalls.push({ jobId, childCount, warnings });
      return okAsync(true);
    },
    markFailed: () => okAsync(true),
    reschedule: () => okAsync(true),
  };
  return stub as unknown as IngestionJobRepository;
}

const makeStubEventRepo = () =>
  ({
    insert: () => okAsync(undefined),
    listByJobId: () => okAsync([]),
    summarizePhaseDurations: () => okAsync([]),
  }) as unknown as IngestionJobEventRepository;

async function runOnce(worker: InstanceType<typeof IngestionJobWorker>) {
  const controller = new AbortController();
  const stop = setTimeout(() => controller.abort(), 50);
  await worker.run(controller.signal);
  clearTimeout(stop);
}

describe("git expander batch enqueue + warnings", () => {
  test("enqueues all cloned files in a single enqueueMany call", async () => {
    cloneResult = {
      owner: "owner",
      repo: "repo",
      ref: "main",
      files: makeFiles(5),
      matched: 5,
      truncated: false,
      committedAt: null,
    };
    const job = makeGitJob();
    const enqueueCalls: unknown[][] = [];
    const markExpandedCalls: MarkExpandedCall[] = [];
    const repo = makeStubRepo(
      job,
      (inputs) => {
        enqueueCalls.push(inputs);
        return okAsync(
          inputs.map(() => ({ deduped: false, job }) as EnqueueManyOutcome),
        );
      },
      markExpandedCalls,
    );

    const worker = new IngestionJobWorker(repo, {} as never, {
      pollIntervalMs: 5,
      heartbeatIntervalMs: 5,
      eventRepo: makeStubEventRepo(),
      cloneAndCollect: stubCloneAndCollect,
    });
    await runOnce(worker);

    expect(enqueueCalls.length).toBe(1);
    expect(enqueueCalls[0]?.length).toBe(5);
    expect(markExpandedCalls.length).toBe(1);
    expect(markExpandedCalls[0]?.childCount).toBe(5);
    expect(markExpandedCalls[0]?.warnings).toEqual([]);
  });

  test("per-file enqueue failures persist as a git_expander_enqueue_failed warning", async () => {
    cloneResult = {
      owner: "owner",
      repo: "repo",
      ref: "main",
      files: makeFiles(3),
      matched: 3,
      truncated: false,
      committedAt: null,
    };
    const job = makeGitJob();
    const markExpandedCalls: MarkExpandedCall[] = [];
    const repo = makeStubRepo(
      job,
      (inputs) =>
        okAsync(
          inputs.map(
            (_, i) =>
              (i === 1
                ? { error: new Error("db exploded") }
                : { deduped: false, job }) as EnqueueManyOutcome,
          ),
        ),
      markExpandedCalls,
    );

    const worker = new IngestionJobWorker(repo, {} as never, {
      pollIntervalMs: 5,
      heartbeatIntervalMs: 5,
      eventRepo: makeStubEventRepo(),
      cloneAndCollect: stubCloneAndCollect,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toMatchObject({
      code: "git_expander_enqueue_failed",
      failedCount: 1,
      totalFiles: 3,
    });
  });

  test("batch-level enqueue failure persists as a warning covering every file", async () => {
    cloneResult = {
      owner: "owner",
      repo: "repo",
      ref: "main",
      files: makeFiles(4),
      matched: 4,
      truncated: false,
      committedAt: null,
    };
    const job = makeGitJob();
    const markExpandedCalls: MarkExpandedCall[] = [];
    const repo = makeStubRepo(
      job,
      () => errAsync(new Error("connection lost")),
      markExpandedCalls,
    );

    const worker = new IngestionJobWorker(repo, {} as never, {
      pollIntervalMs: 5,
      heartbeatIntervalMs: 5,
      eventRepo: makeStubEventRepo(),
      cloneAndCollect: stubCloneAndCollect,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    // One synthetic failure entry represents the whole failed batch call
    // (the dedup/insert never ran), but `totalFiles` still reflects every
    // file that was supposed to be enqueued.
    expect(warnings[0]).toMatchObject({
      code: "git_expander_enqueue_failed",
      failedCount: 1,
      totalFiles: 4,
    });
  });

  test("maxFiles truncation persists as a git_expander_truncated warning", async () => {
    cloneResult = {
      owner: "owner",
      repo: "repo",
      ref: "main",
      files: makeFiles(2),
      matched: 10,
      truncated: true,
      committedAt: null,
    };
    const job = makeGitJob();
    const markExpandedCalls: MarkExpandedCall[] = [];
    const repo = makeStubRepo(
      job,
      (inputs) =>
        okAsync(
          inputs.map(() => ({ deduped: false, job }) as EnqueueManyOutcome),
        ),
      markExpandedCalls,
    );

    const worker = new IngestionJobWorker(repo, {} as never, {
      pollIntervalMs: 5,
      heartbeatIntervalMs: 5,
      eventRepo: makeStubEventRepo(),
      cloneAndCollect: stubCloneAndCollect,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    expect(warnings).toContainEqual(
      expect.objectContaining({
        code: "git_expander_truncated",
        matched: 10,
        collected: 2,
      }),
    );
  });
});
