import { describe, expect, it } from "bun:test";
import { isErr, isOk, okAsync } from "@onrails/result";
import type { Artifact, IngestionJob } from "@renkonos/core";
import { enqueueAndAwaitIngestion } from "./queued-ingestion";
import type { AgentToolServices, ToolCtx } from "./types";

// This suite exercises enqueueAndAwaitIngestion's terminal-status resolution
// and abort handling only. The timeout branch (pollForTerminalArtifact's
// `Date.now() - startedAt >= config.timeoutMs` check) is hardcoded to
// DEFAULT_WAIT_TIMEOUT_MS (5 minutes) with no parameter or env override on
// the public entry point — exercising it for real would need a ~300s sleep,
// which blows the fast-test budget. No injectable clock/config seam exists
// without changing the module, so that path (and the cancel-on-timeout call
// bundled with it) is left untested per the task's guidance.

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const JOB_ID = "b48be87c-3c2a-4520-b4d8-923fd989e0c5";
const ARTIFACT_ID = "45f63eb6-28ef-4352-b6f0-bbcda4d3d28d";

const baseJob = (overrides: Partial<IngestionJob> = {}): IngestionJob => ({
  id: JOB_ID,
  workspaceId: TEST_WORKSPACE_ID,
  kind: "text",
  status: "queued",
  input: {
    kind: "text",
    title: "Doc",
    type: "markdown",
    content: "# Doc",
    metadata: {},
    extractGraph: false,
  },
  requestHash: "hash",
  artifactId: null,
  parentJobId: null,
  resumed: false,
  warnings: [],
  errorCode: null,
  errorMessage: null,
  attempts: 1,
  maxAttempts: 3,
  leaseReclaims: 0,
  runAfter: new Date(),
  claimedBy: null,
  startedAt: new Date(),
  finishedAt: new Date(),
  lastHeartbeatAt: new Date(),
  heartbeatMetadata: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

// Fixed timestamps: baseArtifact() is called both to seed the mock and to
// build the toEqual() expectation, so `new Date()` would flake whenever the
// two calls straddle a millisecond boundary.
const FIXED_TS = new Date("2026-01-01T00:00:00.000Z");

const baseArtifact = (overrides: Partial<Artifact> = {}): Artifact => ({
  id: ARTIFACT_ID,
  workspaceId: TEST_WORKSPACE_ID,
  type: "markdown",
  title: "Doc",
  content: "# Doc",
  contentHash: "hash",
  metadata: {},
  sourcePath: null,
  occurredAt: null,
  occurredAtSource: null,
  mimeType: null,
  createdAt: FIXED_TS,
  updatedAt: FIXED_TS,
  ...overrides,
});

type FakeRepos = {
  findById?: AgentToolServices["ingestionJobRepo"]["findById"];
  cancel?: AgentToolServices["ingestionJobRepo"]["cancel"];
  artifactFindById?: AgentToolServices["artifactRepo"]["findById"];
};

const makeServices = ({
  findById = () => okAsync(baseJob()),
  cancel = () => okAsync(null),
  artifactFindById = () => okAsync(null),
}: FakeRepos = {}): AgentToolServices => ({
  ingestionService: {} as AgentToolServices["ingestionService"],
  searchService: {} as AgentToolServices["searchService"],
  chunkRepo: {} as AgentToolServices["chunkRepo"],
  extractionService: {} as AgentToolServices["extractionService"],
  graphService: {} as AgentToolServices["graphService"],
  resolutionService: {} as AgentToolServices["resolutionService"],
  entityRepo: {} as AgentToolServices["entityRepo"],
  settings: {} as AgentToolServices["settings"],
  workspaceRepo: {} as AgentToolServices["workspaceRepo"],
  workspaceDriftRepo: {} as AgentToolServices["workspaceDriftRepo"],
  llmModelRepo: {} as AgentToolServices["llmModelRepo"],
  evalRunRepo: {} as AgentToolServices["evalRunRepo"],
  ingestionJobRepo: {
    enqueue: () => okAsync({ deduped: false, job: baseJob() }),
    findById,
    cancel,
  } as unknown as AgentToolServices["ingestionJobRepo"],
  artifactRepo: {
    findById: artifactFindById,
  } as unknown as AgentToolServices["artifactRepo"],
});

const ctx = (overrides: Partial<ToolCtx> = {}): ToolCtx => ({
  workspaceId: TEST_WORKSPACE_ID,
  ...overrides,
});

const input = {
  kind: "text" as const,
  title: "Doc",
  type: "markdown" as const,
  content: "# Doc",
  metadata: {},
  extractGraph: false,
};

describe("enqueueAndAwaitIngestion terminal status resolution", () => {
  it("resolves Ok with the artifact when the job succeeds", async () => {
    const services = makeServices({
      findById: () =>
        okAsync(baseJob({ status: "succeeded", artifactId: ARTIFACT_ID })),
      artifactFindById: () => okAsync(baseArtifact()),
    });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toEqual(baseArtifact());
  });

  it("errs with the job's error message when the job fails", async () => {
    const services = makeServices({
      findById: () =>
        okAsync(baseJob({ status: "failed", errorMessage: "boom" })),
    });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.message).toBe("boom");
  });

  it("falls back to a generic message (with error code) when a failed job has none", async () => {
    const services = makeServices({
      findById: () =>
        okAsync(
          baseJob({
            status: "failed",
            errorMessage: null,
            errorCode: "fetch_failed",
          }),
        ),
    });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toBe(
        "Queued ingestion job failed (fetch_failed).",
      );
    }
  });

  it("errs when the job is canceled", async () => {
    const services = makeServices({
      findById: () =>
        okAsync(
          baseJob({ status: "canceled", errorMessage: "Canceled by user" }),
        ),
    });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.message).toBe("Canceled by user");
  });

  it("errs when the job disappears (findById returns null)", async () => {
    const services = makeServices({ findById: () => okAsync(null) });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toBe(
        `Queued ingestion job ${JOB_ID} disappeared.`,
      );
    }
  });

  it("errs when a succeeded job has no artifact id", async () => {
    const services = makeServices({
      findById: () =>
        okAsync(baseJob({ status: "succeeded", artifactId: null })),
    });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toBe(
        `Queued ingestion job ${JOB_ID} succeeded without an artifact id.`,
      );
    }
  });

  it("errs when the succeeded job's artifact record is missing", async () => {
    const services = makeServices({
      findById: () =>
        okAsync(baseJob({ status: "succeeded", artifactId: ARTIFACT_ID })),
      artifactFindById: () => okAsync(null),
    });

    const result = await enqueueAndAwaitIngestion(input, services, ctx());

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toBe(
        `Artifact ${ARTIFACT_ID} from queued ingestion job ${JOB_ID} was not found.`,
      );
    }
  });
});

describe("enqueueAndAwaitIngestion abort handling", () => {
  it("honors an already-aborted signal without polling the job status", async () => {
    let findByIdCalls = 0;
    const cancelCalls: Array<{
      jobId: string;
      workspaceId: string;
      reason?: string;
    }> = [];
    const services = makeServices({
      findById: () => {
        findByIdCalls += 1;
        return okAsync(baseJob());
      },
      cancel: (jobId: string, workspaceId: string, reason?: string) => {
        cancelCalls.push({ jobId, workspaceId, reason });
        return okAsync(null);
      },
    });
    const controller = new AbortController();
    controller.abort();

    const result = await enqueueAndAwaitIngestion(
      input,
      services,
      ctx({ signal: controller.signal }),
    );

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.message).toBe(
        "Ingestion was canceled because the tool call aborted.",
      );
    }
    // The abort check short-circuits before ever consulting job status.
    expect(findByIdCalls).toBe(0);
    expect(cancelCalls).toEqual([
      {
        jobId: JOB_ID,
        workspaceId: TEST_WORKSPACE_ID,
        reason: "Tool call aborted while waiting for queued ingestion",
      },
    ]);
  });
});
