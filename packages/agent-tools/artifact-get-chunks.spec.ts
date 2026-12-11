import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import {
  artifactGetChunksOutput,
  executeArtifactGetChunks,
} from "./artifact-get-chunks";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = {
  workspaceId: "00000000-0000-0000-0000-000000000001",
  traceId: "trace",
};

const chunkId = (index: number) =>
  `00000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
const chunk = (index: number, metadata: Record<string, unknown> = {}) => ({
  id: chunkId(index),
  index,
  content: `chunk-${index}`,
  metadata: {
    startOffset: index * 100,
    endOffset: index * 100 + 90,
    overlapChars: 10,
    ...metadata,
  },
});

const makeServices = (chunkCount: number) => {
  const calls: Array<{ from: number; to: number }> = [];
  const services = {
    chunkRepo: {
      countByArtifactId: () => okAsync(chunkCount),
      findByArtifactIdRange: (
        _artifactId: string,
        _workspaceId: string,
        from: number,
        to: number,
      ) => {
        calls.push({ from, to });
        const upper = Math.min(to, chunkCount - 1);
        return okAsync(
          Array.from({ length: Math.max(0, upper - from + 1) }, (_, i) =>
            chunk(from + i),
          ),
        );
      },
    } as unknown as AgentToolServices["chunkRepo"],
  } as AgentToolServices;
  return { services, calls };
};

describe("executeArtifactGetChunks (#205)", () => {
  it("returns the inclusive range with the artifact's chunkCount", async () => {
    const { services } = makeServices(10);
    const out = unwrapOr(
      await executeArtifactGetChunks(
        { artifactId: "a", fromChunk: 2, toChunk: 4 },
        services,
        ctx,
      ),
      undefined,
    );
    expect(out?.found).toBe(true);
    expect(out?.chunkCount).toBe(10);
    expect(out?.chunks.map((c) => c.index)).toEqual([2, 3, 4]);
    expect(artifactGetChunksOutput.safeParse(out).success).toBe(true);
  });

  it("defaults toChunk to fromChunk (single-chunk read)", async () => {
    const { services } = makeServices(10);
    const out = unwrapOr(
      await executeArtifactGetChunks(
        { artifactId: "a", fromChunk: 3 },
        services,
        ctx,
      ),
      undefined,
    );
    expect(out?.chunks.map((c) => c.index)).toEqual([3]);
  });

  it("clamps oversized ranges to the per-call cap", async () => {
    const { services, calls } = makeServices(100);
    await executeArtifactGetChunks(
      { artifactId: "a", fromChunk: 0, toChunk: 99 },
      services,
      ctx,
    );
    expect(calls[0]).toEqual({ from: 0, to: 19 });
  });

  it("surfaces each chunk's id and span so citations can point at a passage", async () => {
    const { services } = makeServices(10);
    const out = unwrapOr(
      await executeArtifactGetChunks(
        { artifactId: "a", fromChunk: 2 },
        services,
        ctx,
      ),
      undefined,
    );
    expect(out?.chunks[0]?.id).toBe(chunkId(2));
    expect(out?.chunks[0]?.span).toEqual({ startOffset: 200, endOffset: 290 });
  });

  it("reports a null span for chunks ingested before spans were recorded", async () => {
    const { services } = makeServices(10);
    services.chunkRepo.findByArtifactIdRange = (() =>
      okAsync([
        { id: chunkId(0), index: 0, content: "legacy", metadata: {} },
      ])) as unknown as AgentToolServices["chunkRepo"]["findByArtifactIdRange"];
    const out = unwrapOr(
      await executeArtifactGetChunks(
        { artifactId: "a", fromChunk: 0 },
        services,
        ctx,
      ),
      undefined,
    );
    expect(out?.chunks[0]?.span).toBeNull();
    expect(artifactGetChunksOutput.safeParse(out).success).toBe(true);
  });

  it("reports found: false for an unknown artifact", async () => {
    const { services } = makeServices(0);
    const out = unwrapOr(
      await executeArtifactGetChunks(
        { artifactId: "missing", fromChunk: 0 },
        services,
        ctx,
      ),
      undefined,
    );
    expect(out?.found).toBe(false);
    expect(out?.chunks).toEqual([]);
  });
});
