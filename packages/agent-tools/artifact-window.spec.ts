import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import {
  type ArtifactWindowOutput,
  artifactWindowInput,
  executeArtifactWindow,
} from "./artifact-window";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };

const fallback: ArtifactWindowOutput = {
  artifacts: [],
  total: 0,
  truncated: false,
};

const row = {
  id: "11111111-1111-4111-8111-111111111111",
  type: "note",
  title: "A note",
  createdAt: new Date("2026-03-02T00:00:00.000Z"),
};

const servicesWith = (items: (typeof row)[], total: number) =>
  ({
    artifactRepo: { listWindow: () => okAsync({ items, total }) },
  }) as unknown as AgentToolServices;

describe("artifact_window input", () => {
  it("defaults limit and caps it at 1000", () => {
    expect(artifactWindowInput.parse({}).limit).toBe(200);
    expect(artifactWindowInput.safeParse({ limit: 1_000 }).success).toBe(true);
    expect(artifactWindowInput.safeParse({ limit: 1_001 }).success).toBe(false);
  });
});

describe("executeArtifactWindow", () => {
  it("serializes createdAt and reports an untruncated window", async () => {
    const out = unwrapOr(
      await executeArtifactWindow({ limit: 200 }, servicesWith([row], 1), ctx),
      fallback,
    );
    expect(out.artifacts[0]?.createdAt).toBe("2026-03-02T00:00:00.000Z");
    expect(out.truncated).toBe(false);
  });

  it("flags truncation when the filter matches more than the limit returned", async () => {
    const out = unwrapOr(
      await executeArtifactWindow({ limit: 1 }, servicesWith([row], 42), ctx),
      fallback,
    );
    expect(out.truncated).toBe(true);
    expect(out.total).toBe(42);
  });
});
