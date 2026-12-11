import { describe, expect, it } from "bun:test";
import type { IngestionJobListItem } from "~/server/services";
import {
  ingestionJobBucket,
  isUnprocessedIngestionJob,
  surfacedIngestionJobIds,
} from "./surfaced-ingestion-job-ids";

const baseJob: IngestionJobListItem = {
  jobId: "job-1",
  status: "queued",
  url: "https://example.com",
  extractGraph: false,
  artifactId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  warningCount: 0,
  resumed: false,
  errorMessage: null,
};

describe("ingestionJobBucket", () => {
  it("treats finishedAt as terminal even when status is stale", () => {
    expect(
      ingestionJobBucket({
        ...baseJob,
        status: "queued",
        finishedAt: "2026-01-01T00:01:00.000Z",
      }),
    ).toBe("terminal");
  });

  it("keeps active jobs in queue/running buckets", () => {
    expect(ingestionJobBucket({ ...baseJob, status: "queued" })).toBe("queued");
    expect(
      ingestionJobBucket({
        ...baseJob,
        status: "running",
        startedAt: "2026-01-01T00:00:10.000Z",
      }),
    ).toBe("running");
  });
});

describe("isUnprocessedIngestionJob", () => {
  it("is false for terminal jobs", () => {
    expect(
      isUnprocessedIngestionJob({
        ...baseJob,
        status: "succeeded",
        finishedAt: "2026-01-01T00:01:00.000Z",
      }),
    ).toBe(false);
  });

  it("is true for queued and running jobs", () => {
    expect(isUnprocessedIngestionJob({ ...baseJob, status: "queued" })).toBe(
      true,
    );
    expect(isUnprocessedIngestionJob({ ...baseJob, status: "running" })).toBe(
      true,
    );
  });
});

describe("surfacedIngestionJobIds", () => {
  it("keeps in-flight session jobs visible in the rail", () => {
    expect(
      surfacedIngestionJobIds({
        sessionJobIds: ["batch-a"],
        recentJobs: [{ ...baseJob, jobId: "batch-a", status: "running" }],
        mode: "batch",
        runKind: "idle",
      }),
    ).toEqual([]);
  });

  it("hides terminal session jobs already shown in the main column", () => {
    expect(
      surfacedIngestionJobIds({
        sessionJobIds: ["batch-a", "batch-b"],
        recentJobs: [
          {
            ...baseJob,
            jobId: "batch-a",
            status: "succeeded",
            finishedAt: "2026-01-01T00:01:00.000Z",
          },
          { ...baseJob, jobId: "batch-b", status: "running" },
        ],
        mode: "batch",
        runKind: "idle",
      }),
    ).toEqual(["batch-a"]);
  });

  it("keeps single-mode url job visible while running", () => {
    expect(
      surfacedIngestionJobIds({
        sessionJobIds: [],
        recentJobs: [{ ...baseJob, jobId: "job-9", status: "running" }],
        mode: "single",
        urlJobId: "job-9",
        runKind: "running",
      }),
    ).toEqual([]);
  });

  it("hides single-mode url job after it finishes in the main panel", () => {
    expect(
      surfacedIngestionJobIds({
        sessionJobIds: [],
        recentJobs: [],
        mode: "single",
        urlJobId: "job-9",
        runKind: "success",
      }),
    ).toEqual(["job-9"]);
  });
});
