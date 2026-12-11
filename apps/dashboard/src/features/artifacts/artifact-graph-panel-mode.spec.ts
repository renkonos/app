import { describe, expect, test } from "bun:test";
import type { ExtractionRunState } from "~/server/services";
import { deriveArtifactGraphPanelMode } from "./artifact-graph-panel-mode";

const stats = {
  chunkCount: 10,
  embeddingCount: 10,
  entityCount: 4,
  relationCount: 3,
};

const progress = {
  chunksTotal: 10,
  chunksExtracted: 6,
  chunksExtractionFailed: 0,
};

type ActiveRunStatus = "running" | "succeeded" | "failed" | "canceled";
type ActiveRun = Extract<ExtractionRunState, { status: ActiveRunStatus }>;

const run = (
  status: ActiveRunStatus,
  overrides: Partial<ActiveRun> = {},
): ExtractionRunState => ({
  status,
  startedAtMs: 1_000,
  finishedAtMs: null,
  force: false,
  summary: null,
  errorMessage: null,
  title: null,
  canceling: false,
  progress,
  stats,
  ...overrides,
});

const baseInputs = {
  run: undefined,
  hasGraph: false,
  starting: false,
  cancelPending: false,
  progressLoading: false,
};

describe("deriveArtifactGraphPanelMode", () => {
  test("running run wins regardless of graph presence", () => {
    const mode = deriveArtifactGraphPanelMode({
      ...baseInputs,
      run: run("running", { canceling: true }),
      hasGraph: true,
      cancelPending: true,
    });

    expect(mode).toEqual({
      kind: "running",
      startedAtMs: 1_000,
      progress,
      canceling: true,
      cancelPending: true,
    });
  });

  test("canceled run with chunks remaining is paused (resumable)", () => {
    const mode = deriveArtifactGraphPanelMode({
      ...baseInputs,
      run: run("canceled"),
      hasGraph: true,
      starting: true,
    });

    expect(mode).toEqual({
      kind: "paused",
      chunksExtracted: 6,
      chunksTotal: 10,
      starting: true,
    });
  });

  test("canceled run with every chunk done falls through to extracted", () => {
    const mode = deriveArtifactGraphPanelMode({
      ...baseInputs,
      run: run("canceled", {
        progress: { ...progress, chunksExtracted: 10 },
      }),
      hasGraph: true,
    });

    expect(mode.kind).toBe("extracted");
  });

  test("no graph and no active run is empty", () => {
    const mode = deriveArtifactGraphPanelMode({
      ...baseInputs,
      progressLoading: true,
    });

    expect(mode).toEqual({
      kind: "empty",
      starting: false,
      progressLoading: true,
    });
  });

  test("failed run with an existing graph still offers re-extract", () => {
    const mode = deriveArtifactGraphPanelMode({
      ...baseInputs,
      run: run("failed", { errorMessage: "boom" }),
      hasGraph: true,
    });

    expect(mode).toEqual({
      kind: "extracted",
      starting: false,
      lastSuccess: null,
    });
  });

  test("successful run carries its summary into extracted", () => {
    const summary = {
      artifactId: "a-1",
      chunksTotal: 10,
      chunksExtracted: 10,
      chunksSkipped: 0,
      durationMs: 12_345,
    };
    const mode = deriveArtifactGraphPanelMode({
      ...baseInputs,
      run: run("succeeded", { summary }),
      hasGraph: true,
    });

    expect(mode).toEqual({
      kind: "extracted",
      starting: false,
      lastSuccess: summary,
    });
  });
});
