import { describe, expect, it } from "bun:test";
import {
  deriveExtractionEta,
  deriveIngestionDurationMs,
  deriveIngestionEta,
  deriveLinearEta,
  formatCompactEtaLabel,
  formatEtaLabel,
  formatFinishedDurationLabel,
  formatIngestionFootprintLine,
  formatStorageImpactLabel,
  ingestionWorkUnits,
} from "./ingestion-timing";

const baseProgress = {
  chunksTotal: 10,
  chunksEmbedded: 0,
  chunksEmbeddingFailed: 0,
  chunksExtracted: 0,
  chunksExtractionFailed: 0,
  chunksExtractionNeedsReview: 0,
};

describe("deriveLinearEta", () => {
  it("extrapolates remaining work from average rate", () => {
    // 60s elapsed, 5/10 done → 12s/unit × 5 remaining = 60s
    expect(
      deriveLinearEta({
        elapsedMs: 60_000,
        workDone: 5,
        workTotal: 10,
      }),
    ).toBe(60_000);
  });

  it("returns null when no work completed yet", () => {
    expect(
      deriveLinearEta({ elapsedMs: 1000, workDone: 0, workTotal: 10 }),
    ).toBeNull();
  });

  it("returns null when canceling", () => {
    expect(
      deriveLinearEta({
        elapsedMs: 60_000,
        workDone: 5,
        workTotal: 10,
        canceling: true,
      }),
    ).toBeNull();
  });

  it("returns null when all work is done", () => {
    expect(
      deriveLinearEta({ elapsedMs: 60_000, workDone: 10, workTotal: 10 }),
    ).toBeNull();
  });
});

describe("ingestionWorkUnits", () => {
  it("counts embed-only as one unit per chunk", () => {
    expect(
      ingestionWorkUnits(
        { ...baseProgress, chunksEmbedded: 4, chunksEmbeddingFailed: 1 },
        false,
      ),
    ).toEqual({ workDone: 5, workTotal: 10 });
  });

  it("counts embed + extract as two units per chunk when graph is on", () => {
    expect(
      ingestionWorkUnits(
        {
          ...baseProgress,
          chunksEmbedded: 10,
          chunksExtracted: 3,
          chunksExtractionFailed: 1,
        },
        true,
      ),
    ).toEqual({ workDone: 14, workTotal: 20 });
  });
});

describe("deriveIngestionEta", () => {
  it("returns null before chunk progress exists", () => {
    expect(
      deriveIngestionEta({
        elapsedMs: 5000,
        progress: null,
        extractGraph: true,
      }),
    ).toBeNull();
  });

  it("derives ETA once embedding has started", () => {
    const eta = deriveIngestionEta({
      elapsedMs: 20_000,
      progress: { ...baseProgress, chunksEmbedded: 2 },
      extractGraph: false,
    });
    // 20s / 2 units × 8 remaining = 80s
    expect(eta).toBe(80_000);
  });
});

describe("deriveExtractionEta", () => {
  it("uses extraction completion counts only", () => {
    const eta = deriveExtractionEta({
      elapsedMs: 30_000,
      chunksTotal: 6,
      chunksExtracted: 2,
      chunksFailed: 1,
    });
    // 30s / 3 × 3 remaining = 30s
    expect(eta).toBe(30_000);
  });
});

describe("deriveIngestionDurationMs", () => {
  it("computes finished duration from ISO timestamps", () => {
    expect(
      deriveIngestionDurationMs({
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: "2026-01-01T00:02:17.000Z",
      }),
    ).toBe(137_000);
  });

  it("returns null when timestamps are missing", () => {
    expect(
      deriveIngestionDurationMs({ startedAt: null, finishedAt: null }),
    ).toBeNull();
    expect(
      deriveIngestionDurationMs({
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: null,
      }),
    ).toBeNull();
  });
});

describe("format labels", () => {
  it("formats ETA labels", () => {
    expect(formatEtaLabel(null)).toBe("Estimating…");
    expect(formatEtaLabel(137_000)).toBe("ETA ~2m 17s");
    expect(formatCompactEtaLabel(60_000)).toBe("~1m left");
    expect(formatCompactEtaLabel(null)).toBeNull();
  });

  it("formats finished duration", () => {
    expect(formatFinishedDurationLabel(137_000)).toBe("Took 2m 17s");
    expect(formatFinishedDurationLabel(null)).toBeNull();
  });

  it("formats storage impact", () => {
    expect(formatStorageImpactLabel(1_572_864)).toBe("Stored 1.5 MB");
    expect(formatStorageImpactLabel(0)).toBeNull();
    expect(formatStorageImpactLabel(null)).toBeNull();
  });

  it("joins finished duration and storage footprint", () => {
    expect(
      formatIngestionFootprintLine({
        durationMs: 137_000,
        storageBytes: 1_572_864,
      }),
    ).toBe("Took 2m 17s · Stored 1.5 MB");
    expect(
      formatIngestionFootprintLine({ durationMs: null, storageBytes: null }),
    ).toBeNull();
  });
});
