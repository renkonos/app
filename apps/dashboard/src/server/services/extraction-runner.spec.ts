import { describe, expect, it, mock } from "bun:test";
import type { Artifact } from "@renkonos/core";
import { okAsync, ResultAsync } from "@renkonos/core";
import type { ExtractFromArtifactSummary } from "@renkonos/graph";
import type { ArtifactStats } from "@renkonos/storage";
import type { ExtractionProgressCounts } from "./dto";

// The raw shape `extractionService.extractFromArtifact` resolves to — the
// runner adds `durationMs` itself before storing it as `entry.summary`.
type ExtractSummary = ExtractFromArtifactSummary;

type ExtractCallOptions = { force: boolean; signal: AbortSignal };

const stubArtifact: Artifact = {
  id: "artifact-stub",
  workspaceId: "ws-stub",
  type: "text",
  title: "Stub Artifact",
  content: "",
  contentHash: "hash",
  metadata: {},
  sourcePath: null,
  occurredAt: null,
  occurredAtSource: null,
  mimeType: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const stubStats: ArtifactStats = {
  chunkCount: 0,
  embeddingCount: 0,
  entityCount: 0,
  relationCount: 0,
};

const zeroProgress: ExtractionProgressCounts = {
  chunksTotal: 0,
  chunksExtracted: 0,
  chunksExtractionFailed: 0,
};

// `extractFromArtifact` is the only seam the runner calls into for the
// actual extraction work; everything else (title snapshot, stats) is
// best-effort dashboard chrome. Controlling this one mock lets us drive
// every state transition (running -> succeeded/failed/canceled).
const extractFromArtifact =
  mock<
    (
      artifactId: string,
      workspaceId: string,
      opts: ExtractCallOptions,
    ) => ResultAsync<ExtractSummary, Error>
  >();
const markExtractionPending = mock(() => okAsync(undefined));
const countProgressByArtifactId = mock(() => okAsync(zeroProgress));

// `mock.module` is process-global and outlives this file, so every export the
// real module has must be stubbed here — not just the ones this spec uses. A
// partial namespace makes any later spec sharing the process fail to link with
// `SyntaxError: Export named '<missing>' not found`, and which specs share a
// process depends on the runner's sharding (it bit CI, not macOS).
mock.module("~/server/agent/services", () => ({
  getDashboardServices: async () => ({
    chunkRepo: {
      markExtractionPending,
      countProgressByArtifactId,
    },
    artifactRepo: {
      findById: () => okAsync(stubArtifact),
      stats: () => okAsync(stubStats),
    },
    extractionService: {
      extractFromArtifact,
    },
  }),
  createDashboardServices: () => {
    throw new Error("createDashboardServices is not stubbed in this spec");
  },
  resetDashboardServicesCache: () => {},
}));

const {
  startArtifactExtraction,
  cancelArtifactExtraction,
  getArtifactExtractionProgress,
} = await import("./extraction-runner");

/** Resolves once `predicate` is true, polling on a short interval. Keeps
 * assertions fast without coupling to the exact microtask depth of the
 * runner's internal promise chain. */
async function waitUntil(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 200,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (await predicate()) return;
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitUntil: condition never became true");
    }
    await Bun.sleep(5);
  }
}

/**
 * A `ResultAsync` + external resolvers, so a test can let
 * `extractFromArtifact` hang mid-run, assert "running" state, then
 * release it as either a clean success or a business-logic failure —
 * without ever throwing (that would exercise the crash/catch path
 * instead of the `isOk(result)` branch this runner distinguishes).
 */
function deferredExtraction(): {
  resultAsync: ResultAsync<ExtractSummary, Error>;
  resolveOk: (value: ExtractSummary) => void;
  resolveErr: (error: Error) => void;
} {
  let resolveOk!: (value: ExtractSummary) => void;
  let rejectFn!: (error: Error) => void;
  const promise = new Promise<ExtractSummary>((res, rej) => {
    resolveOk = res;
    rejectFn = rej;
  });
  const resultAsync = ResultAsync.fromPromise(promise, (e) =>
    e instanceof Error ? e : new Error(String(e)),
  );
  return { resultAsync, resolveOk, resolveErr: rejectFn };
}

let seq = 0;
/** Unique (workspaceId, artifactId) pair per test — the runner's run-map is
 * module-level state, so reusing ids across tests would leak entries. */
function nextIds(): { workspaceId: string; artifactId: string } {
  seq += 1;
  return { workspaceId: `ws-${seq}`, artifactId: `artifact-${seq}` };
}

describe("extraction-runner", () => {
  it("flips running -> succeeded and records the summary", async () => {
    const { workspaceId, artifactId } = nextIds();
    const { resultAsync, resolveOk } = deferredExtraction();
    extractFromArtifact.mockImplementation(() => resultAsync);

    const outcome = await startArtifactExtraction(
      workspaceId,
      artifactId,
      false,
    );
    expect(outcome.kind).toBe("started");

    const running = await getArtifactExtractionProgress(
      workspaceId,
      artifactId,
    );
    expect(running.status).toBe("running");

    resolveOk({
      artifactId,
      chunksTotal: 3,
      chunksExtracted: 3,
      chunksSkipped: 0,
    });
    await waitUntil(
      async () =>
        (await getArtifactExtractionProgress(workspaceId, artifactId))
          .status !== "running",
    );

    const final = await getArtifactExtractionProgress(workspaceId, artifactId);
    expect(final.status).toBe("succeeded");
    if (final.status === "idle") throw new Error("unreachable");
    expect(final.summary).toEqual({
      artifactId,
      chunksTotal: 3,
      chunksExtracted: 3,
      chunksSkipped: 0,
      durationMs: final.summary?.durationMs ?? -1,
    });
    expect(final.errorMessage).toBeNull();
  });

  it("flips running -> failed and records the error message", async () => {
    const { workspaceId, artifactId } = nextIds();
    const { resultAsync, resolveErr } = deferredExtraction();
    extractFromArtifact.mockImplementation(() => resultAsync);

    await startArtifactExtraction(workspaceId, artifactId, false);
    resolveErr(new Error("extraction blew up"));

    await waitUntil(
      async () =>
        (await getArtifactExtractionProgress(workspaceId, artifactId))
          .status !== "running",
    );

    const final = await getArtifactExtractionProgress(workspaceId, artifactId);
    expect(final.status).toBe("failed");
    if (final.status === "idle") throw new Error("unreachable");
    expect(final.errorMessage).toBe("extraction blew up");
    expect(final.summary).toBeNull();
  });

  it("cancel aborts the signal and a clean settle after abort maps to canceled, not succeeded", async () => {
    const { workspaceId, artifactId } = nextIds();
    const { resultAsync, resolveOk } = deferredExtraction();
    let seenSignal: AbortSignal | undefined;
    extractFromArtifact.mockImplementation((_id, _ws, opts) => {
      seenSignal = opts.signal;
      return resultAsync;
    });

    await startArtifactExtraction(workspaceId, artifactId, false);

    const cancelOutcome = cancelArtifactExtraction(workspaceId, artifactId);
    expect(cancelOutcome.kind).toBe("canceled");
    expect(seenSignal?.aborted).toBe(true);

    // The worker pool drains in-flight calls and still resolves Ok —
    // the runner must read that as "canceled" because the signal fired,
    // not a clean "succeeded".
    resolveOk({
      artifactId,
      chunksTotal: 2,
      chunksExtracted: 1,
      chunksSkipped: 1,
    });
    await waitUntil(
      async () =>
        (await getArtifactExtractionProgress(workspaceId, artifactId))
          .status !== "running",
    );

    const final = await getArtifactExtractionProgress(workspaceId, artifactId);
    expect(final.status).toBe("canceled");
  });

  it("cancel on an unknown (or already-terminal) run reports not-running", async () => {
    const { workspaceId, artifactId } = nextIds();
    const outcome = cancelArtifactExtraction(workspaceId, artifactId);
    expect(outcome).toEqual({ kind: "not-running" });
  });

  it("starting a run that is already running returns already-running instead of racing a second one", async () => {
    const { workspaceId, artifactId } = nextIds();
    const { resultAsync } = deferredExtraction();
    extractFromArtifact.mockClear();
    extractFromArtifact.mockImplementation(() => resultAsync);

    const first = await startArtifactExtraction(workspaceId, artifactId, false);
    expect(first.kind).toBe("started");

    const second = await startArtifactExtraction(
      workspaceId,
      artifactId,
      false,
    );
    expect(second.kind).toBe("already-running");
    expect(second.startedAt).toBe(first.startedAt);
    expect(extractFromArtifact).toHaveBeenCalledTimes(1);
  });

  it("evicts a terminal run past its TTL, falling back to idle on the next poll", async () => {
    const { workspaceId, artifactId } = nextIds();
    extractFromArtifact.mockImplementation(() =>
      okAsync({
        artifactId,
        chunksTotal: 1,
        chunksExtracted: 1,
        chunksSkipped: 0,
      }),
    );

    await startArtifactExtraction(workspaceId, artifactId, false);
    await waitUntil(
      async () =>
        (await getArtifactExtractionProgress(workspaceId, artifactId))
          .status !== "running",
    );
    const settled = await getArtifactExtractionProgress(
      workspaceId,
      artifactId,
    );
    expect(settled.status).toBe("succeeded");

    // Fast-forward the clock past TERMINAL_RUN_TTL_MS (5 minutes) so the
    // next poll's `pruneTerminalRuns()` evicts the entry.
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 6 * 60_000;
      const afterTtl = await getArtifactExtractionProgress(
        workspaceId,
        artifactId,
      );
      expect(afterTtl.status).toBe("idle");
    } finally {
      Date.now = realNow;
    }
  });
});
