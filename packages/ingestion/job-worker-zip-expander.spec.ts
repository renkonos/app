import { describe, expect, test } from "bun:test";
import { errAsync, okAsync } from "@onrails/result";
import type {
  IngestionJob,
  IngestionWarning,
  ZipIngestionJobInput,
} from "@renkonos/core";
import type {
  EnqueueManyOutcome,
  IngestionJobEventRepository,
  IngestionJobRepository,
} from "@renkonos/storage";
import { IngestionJobWorker } from "./job-worker";
import type { ZipExtractResult, ZippedEntry } from "./zip-extract";

/**
 * `#processZipExpander` (packages/ingestion/job-worker.ts) mirrors
 * `#processGitExpander`: it batch-enqueues one `upload` child per extracted
 * entry via `enqueueMany`, turns per-file/batch enqueue failures into a
 * `zip_expander_enqueue_failed` warning, `maxFiles` truncation into a
 * `zip_expander_truncated` warning, and unsafe/oversized entries into a
 * `zip_expander_rejected_entries` warning — all non-fatal to the parent job.
 *
 * `extractZip` reads the staged archive off disk, so tests inject a stub via
 * the worker's `extractZip` ctor option rather than `mock.module`, which
 * replaces the module process-wide (bun runs every spec file in one process)
 * and would leak into zip-extract.spec.ts's real-impl tests.
 */

let extractResult: ZipExtractResult = {
  files: [],
  matched: 0,
  truncated: false,
  rejected: 0,
};

const stubExtractZip = () => okAsync(extractResult);

const makeEntries = (n: number): ZippedEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    path: `file-${i}.txt`,
    stagedPath: `/tmp/staged-${i}`,
    byteSize: 10,
  }));

function makeZipJob(overrides: Partial<IngestionJob> = {}): IngestionJob {
  const now = new Date();
  const input: ZipIngestionJobInput = {
    kind: "zip",
    uploadPath: "/tmp/archive.zip",
    filename: "archive.zip",
    byteSize: 1024,
    extractGraph: false,
  };
  return {
    id: "job-zip-1",
    workspaceId: "00000000-0000-4000-8000-000000000099",
    kind: "zip",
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

describe("zip expander batch enqueue + warnings", () => {
  test("enqueues all extracted entries in a single enqueueMany call", async () => {
    extractResult = {
      files: makeEntries(5),
      matched: 5,
      truncated: false,
      rejected: 0,
    };
    const job = makeZipJob();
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
      extractZip: stubExtractZip,
    });
    await runOnce(worker);

    expect(enqueueCalls.length).toBe(1);
    expect(enqueueCalls[0]?.length).toBe(5);
    expect(markExpandedCalls.length).toBe(1);
    expect(markExpandedCalls[0]?.childCount).toBe(5);
    expect(markExpandedCalls[0]?.warnings).toEqual([]);
  });

  test("per-file enqueue failures persist as a zip_expander_enqueue_failed warning", async () => {
    extractResult = {
      files: makeEntries(3),
      matched: 3,
      truncated: false,
      rejected: 0,
    };
    const job = makeZipJob();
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
      extractZip: stubExtractZip,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toMatchObject({
      code: "zip_expander_enqueue_failed",
      failedCount: 1,
      totalFiles: 3,
    });
  });

  test("batch-level enqueue failure persists as a warning covering every file", async () => {
    extractResult = {
      files: makeEntries(4),
      matched: 4,
      truncated: false,
      rejected: 0,
    };
    const job = makeZipJob();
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
      extractZip: stubExtractZip,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    expect(warnings[0]).toMatchObject({
      code: "zip_expander_enqueue_failed",
      failedCount: 1,
      totalFiles: 4,
    });
  });

  test("maxFiles truncation persists as a zip_expander_truncated warning", async () => {
    extractResult = {
      files: makeEntries(2),
      matched: 10,
      truncated: true,
      rejected: 0,
    };
    const job = makeZipJob();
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
      extractZip: stubExtractZip,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    expect(warnings).toContainEqual(
      expect.objectContaining({
        code: "zip_expander_truncated",
        matched: 10,
        collected: 2,
      }),
    );
  });

  test("rejected entries persist as a zip_expander_rejected_entries warning", async () => {
    extractResult = {
      files: makeEntries(2),
      matched: 2,
      truncated: false,
      rejected: 3,
    };
    const job = makeZipJob();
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
      extractZip: stubExtractZip,
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(1);
    const warnings = markExpandedCalls[0]?.warnings ?? [];
    expect(warnings).toContainEqual(
      expect.objectContaining({
        code: "zip_expander_rejected_entries",
        rejected: 3,
      }),
    );
  });

  test("extraction failure marks the job failed, not expanded", async () => {
    const job = makeZipJob({ attempts: 3, maxAttempts: 3 });
    const markExpandedCalls: MarkExpandedCall[] = [];
    const markFailedCalls: unknown[] = [];
    const queue = [job];
    const repo = {
      claimNext: () => okAsync(queue.shift() ?? null),
      heartbeat: () => okAsync(undefined),
      sweepStaleLeases: () => okAsync({ requeued: 0, failed: 0 }),
      enqueueMany: () => okAsync([]),
      markExpanded: (
        jobId: string,
        childCount: number,
        warnings: IngestionWarning[] = [],
      ) => {
        markExpandedCalls.push({ jobId, childCount, warnings });
        return okAsync(true);
      },
      markFailed: (...args: unknown[]) => {
        markFailedCalls.push(args);
        return okAsync(true);
      },
      reschedule: () => okAsync(true),
    } as unknown as IngestionJobRepository;

    const worker = new IngestionJobWorker(repo, {} as never, {
      pollIntervalMs: 5,
      heartbeatIntervalMs: 5,
      eventRepo: makeStubEventRepo(),
      extractZip: () => errAsync(new Error("corrupt archive")),
    });
    await runOnce(worker);

    expect(markExpandedCalls.length).toBe(0);
    expect(markFailedCalls.length).toBe(1);
  });
});
