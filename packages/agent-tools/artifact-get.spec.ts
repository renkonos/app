import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOk } from "@onrails/result";
import type { Artifact } from "@renkonos/core";
import { executeArtifactGet } from "./artifact-get";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ARTIFACT_ID = "11111111-1111-4111-8111-111111111111";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const artifact = (over: Partial<Artifact> = {}): Artifact => ({
  id: ARTIFACT_ID,
  workspaceId: TEST_WORKSPACE_ID,
  type: "code",
  title: "repo/src/index.ts",
  content: "export const answer = 42;",
  contentHash: "hash",
  metadata: { source: "git", repo: "owner/repo", path: "src/index.ts" },
  sourcePath: null,
  occurredAt: null,
  occurredAtSource: null,
  mimeType: null,
  createdAt: new Date("2026-06-01T00:00:00.000Z"),
  updatedAt: new Date("2026-06-01T00:00:00.000Z"),
  ...over,
});

const makeServices = (
  findById: AgentToolServices["artifactRepo"]["findById"],
): AgentToolServices =>
  ({
    artifactRepo: { findById } as unknown as AgentToolServices["artifactRepo"],
  }) as AgentToolServices;

describe("executeArtifactGet", () => {
  it("returns the artifact with full content when found", async () => {
    const services = makeServices(() => okAsync(artifact()));
    const out = unwrapOk(
      await executeArtifactGet(
        { artifactId: ARTIFACT_ID, maxChars: 50_000 },
        services,
        ctx,
      ),
    );
    expect(out.found).toBe(true);
    expect(out.artifact?.id).toBe(ARTIFACT_ID);
    expect(out.artifact?.type).toBe("code");
    expect(out.artifact?.content).toBe("export const answer = 42;");
    expect(out.artifact?.contentTruncated).toBe(false);
    expect(out.artifact?.contentLength).toBe(25);
    expect(out.artifact?.createdAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("truncates content beyond maxChars but reports the full length", async () => {
    const long = "x".repeat(200);
    const services = makeServices(() => okAsync(artifact({ content: long })));
    const out = unwrapOk(
      await executeArtifactGet(
        { artifactId: ARTIFACT_ID, maxChars: 50 },
        services,
        ctx,
      ),
    );
    expect(out.artifact?.content.length).toBe(50);
    expect(out.artifact?.contentTruncated).toBe(true);
    expect(out.artifact?.contentLength).toBe(200);
  });

  it("reports not found for a missing or foreign id", async () => {
    const services = makeServices(() => okAsync(null));
    const out = unwrapOk(
      await executeArtifactGet(
        { artifactId: ARTIFACT_ID, maxChars: 50_000 },
        services,
        ctx,
      ),
    );
    expect(out.found).toBe(false);
    expect(out.artifact).toBeUndefined();
  });
});
