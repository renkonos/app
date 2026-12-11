import { describe, expect, test } from "bun:test";
import { errAsync, okAsync, ResultAsync } from "@onrails/result";
import type {
  IngestionJob,
  IngestionJobInput,
  IngestionWarning,
} from "@renkonos/core";
import type {
  IngestionJobEventRepository,
  IngestionJobRepository,
} from "@renkonos/storage";
import { WebFetchError } from "@renkonos/web";
import type { IngestionService, IngestResult } from "./ingestion-service";
import { IngestionJobWorker } from "./job-worker";

type IngestWebSignalArgs = {
  signal?: AbortSignal;
};

/**
 * The worker tests are pure unit tests — DB, inference provider, and
 * ingestion service are all stubbed. Goal is to pin the contract:
 *  - happy path → markSucceeded called with artifact + warnings
 *  - retryable error with attempts < max → reschedule
 *  - non-retryable error → markFailed
 *  - per-job timeout → classified as `timeout`, retryable
 */

type RepoCalls = {
  claimed: number;
  succeeded: {
    jobId: string;
    artifactId: string;
    resumed: boolean;
    warnings: IngestionWarning[];
  }[];
  failed: { jobId: string; code: string; message: string }[];
  rescheduled: {
    jobId: string;
    runAfter: Date;
    code: string;
    message: string;
  }[];
  heartbeats: number;
  sweeps: number;
};

function makeJob(overrides: Partial<IngestionJob> = {}): IngestionJob {
  const now = new Date();
  const input: IngestionJobInput = {
    kind: "web",
    url: "https://example.com/test",
    extractGraph: false,
  };
  return {
    id: crypto.randomUUID(),
    workspaceId: "00000000-0000-4000-8000-000000000099",
    kind: "web",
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

function makeStubRepo(
  jobs: IngestionJob[],
  calls: RepoCalls,
): IngestionJobRepository {
  const queue = [...jobs];
  const stub = {
    claimNext: () => {
      calls.claimed += 1;
      const next = queue.shift();
      return okAsync(next ?? null);
    },
    heartbeat: () => {
      calls.heartbeats += 1;
      return okAsync(undefined);
    },
    sweepStaleLeases: () => {
      calls.sweeps += 1;
      return okAsync({ requeued: 0, failed: 0 });
    },
    markSucceeded: (
      jobId: string,
      artifactId: string,
      resumed: boolean,
      warnings: IngestionWarning[],
    ) => {
      calls.succeeded.push({ jobId, artifactId, resumed, warnings });
      return okAsync(true);
    },
    markFailed: (jobId: string, code: string, message: string) => {
      calls.failed.push({ jobId, code, message });
      return okAsync(true);
    },
    reschedule: (
      jobId: string,
      runAfter: Date,
      code: string,
      message: string,
    ) => {
      calls.rescheduled.push({ jobId, runAfter, code, message });
      return okAsync(true);
    },
  };
  return stub as unknown as IngestionJobRepository;
}

const makeStubService = (
  result: ResultAsync<IngestResult, Error>,
): IngestionService =>
  ({
    ingestWeb: () => result,
    ingest: () => result,
  }) as unknown as IngestionService;

const freshCalls = (): RepoCalls => ({
  claimed: 0,
  succeeded: [],
  failed: [],
  rescheduled: [],
  heartbeats: 0,
  sweeps: 0,
});

const makeStubEventRepo = () =>
  ({
    insert: () => okAsync(undefined),
    listByJobId: () => okAsync([]),
    summarizePhaseDurations: () => okAsync([]),
  }) as unknown as IngestionJobEventRepository;

const stubWorkerOptions = {
  pollIntervalMs: 5,
  heartbeatIntervalMs: 5,
  eventRepo: makeStubEventRepo(),
};

async function runOnce(worker: IngestionJobWorker, ms = 50): Promise<void> {
  const controller = new AbortController();
  const stop = setTimeout(() => controller.abort(), ms);
  await worker.run(controller.signal);
  clearTimeout(stop);
}

describe("IngestionJobWorker", () => {
  test("happy path: claim → ingest succeeds → markSucceeded with warnings", async () => {
    const job = makeJob();
    const calls = freshCalls();
    const repo = makeStubRepo([job], calls);
    const service = makeStubService(
      okAsync({
        artifact: {
          id: "art-1",
          workspaceId: job.workspaceId,
          title: "T",
          type: "web",
        } as never,
        warnings: [
          {
            code: "embedding_partial",
            message: "1 of 5",
            failedChunks: 1,
            totalChunks: 5,
          },
        ],
        resumed: false,
      }),
    );

    const worker = new IngestionJobWorker(repo, service, stubWorkerOptions);
    await runOnce(worker, 50);

    expect(calls.succeeded.length).toBe(1);
    expect(calls.succeeded[0]?.artifactId).toBe("art-1");
    expect(calls.succeeded[0]?.warnings.length).toBe(1);
    expect(calls.succeeded[0]?.warnings[0]?.code).toBe("embedding_partial");
    expect(calls.failed.length).toBe(0);
    expect(calls.rescheduled.length).toBe(0);
  });

  test("retryable web fetch error reschedules with backoff (attempts < max)", async () => {
    const job = makeJob({ attempts: 1, maxAttempts: 3 });
    const calls = freshCalls();
    const repo = makeStubRepo([job], calls);
    const service = makeStubService(
      errAsync(new WebFetchError("fetch_failed", "boom", { retryable: true })),
    );
    const worker = new IngestionJobWorker(repo, service, stubWorkerOptions);

    await runOnce(worker, 50);

    expect(calls.rescheduled.length).toBe(1);
    expect(calls.rescheduled[0]?.code).toBe("fetch_failed");
    expect(calls.failed.length).toBe(0);
    expect(calls.succeeded.length).toBe(0);
  });

  test("non-retryable error marks failed even with attempts < max", async () => {
    const job = makeJob({ attempts: 1, maxAttempts: 3 });
    const calls = freshCalls();
    const repo = makeStubRepo([job], calls);
    const service = makeStubService(
      errAsync(
        new WebFetchError("forbidden", "private IP", { retryable: false }),
      ),
    );
    const worker = new IngestionJobWorker(repo, service, stubWorkerOptions);

    await runOnce(worker, 50);

    expect(calls.failed.length).toBe(1);
    expect(calls.failed[0]?.code).toBe("forbidden");
    expect(calls.rescheduled.length).toBe(0);
  });

  test("retryable but attempts >= max marks failed (terminal)", async () => {
    const job = makeJob({ attempts: 3, maxAttempts: 3 });
    const calls = freshCalls();
    const repo = makeStubRepo([job], calls);
    const service = makeStubService(
      errAsync(
        new WebFetchError("fetch_failed", "still flaky", { retryable: true }),
      ),
    );
    const worker = new IngestionJobWorker(repo, service, stubWorkerOptions);

    await runOnce(worker, 50);

    expect(calls.failed.length).toBe(1);
    expect(calls.failed[0]?.code).toBe("fetch_failed");
    expect(calls.rescheduled.length).toBe(0);
  });

  test("per-job timeout classifies as `timeout` and reschedules", async () => {
    const job = makeJob({ attempts: 1, maxAttempts: 3 });
    const calls = freshCalls();
    const repo = makeStubRepo([job], calls);
    // Service that hangs until the abort signal fires; the worker's
    // jobTimeoutMs should be the thing that aborts it.
    const service = {
      ingestWeb: ({ signal }: IngestWebSignalArgs) => {
        const promise = new Promise<IngestResult>((_, reject) => {
          if (signal?.aborted) {
            reject(new Error("aborted"));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true },
          );
        });
        return ResultAsync.fromPromise(promise, (e) =>
          e instanceof Error ? e : new Error(String(e)),
        );
      },
      ingest: () => errAsync(new Error("not used")),
    } as unknown as IngestionService;

    const worker = new IngestionJobWorker(repo, service, {
      pollIntervalMs: 5,
      heartbeatIntervalMs: 5,
      jobTimeoutMs: 10,
    });

    await runOnce(worker, 100);

    // Either rescheduled (timeout fires while attempts < max) — assert
    // that classification went through the timeout path.
    const all = [...calls.rescheduled, ...calls.failed];
    expect(all.length).toBe(1);
    expect(all[0]?.code).toBe("timeout");
  });

  test("text-kind ingest unknown error → ingest_failed retryable", async () => {
    const textInput: IngestionJobInput = {
      kind: "text",
      title: "T",
      type: "note",
      content: "...",
      metadata: {},
      extractGraph: false,
    };
    const job = makeJob({ kind: "text", input: textInput, attempts: 1 });
    const calls = freshCalls();
    const repo = makeStubRepo([job], calls);
    const service = makeStubService(errAsync(new Error("DB exploded")));
    const worker = new IngestionJobWorker(repo, service, stubWorkerOptions);

    await runOnce(worker, 50);

    expect(calls.rescheduled.length).toBe(1);
    expect(calls.rescheduled[0]?.code).toBe("ingest_failed");
  });
});
