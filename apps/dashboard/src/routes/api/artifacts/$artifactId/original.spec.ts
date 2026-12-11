import { describe, expect, it } from "bun:test";
import { type Artifact, ArtifactSchema } from "@renkonos/core";
import {
  type ArtifactOriginalServices,
  createArtifactOriginalHandler,
} from "./original";

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";

const artifact = (over: Partial<Artifact> = {}): Artifact => ({
  ...ArtifactSchema.parse({
    workspaceId: WORKSPACE_ID,
    type: "document",
    title: "Quarterly report",
    content: "body",
    contentHash: "hash",
  }),
  ...over,
});

const get = (query = `?workspace=${WORKSPACE_ID}`): Request =>
  new Request(`http://localhost/api/artifacts/a1/original${query}`);

const services = (
  over: Partial<ArtifactOriginalServices> = {},
): ArtifactOriginalServices => ({
  getSessionUserId: () => Promise.resolve("test-user"),
  loadArtifact: () => Promise.resolve(artifact()),
  ...over,
});

const call = (over: Partial<ArtifactOriginalServices> = {}, request = get()) =>
  createArtifactOriginalHandler(services(over))({
    request,
    params: { artifactId: "a1" },
  });

describe("api.artifacts.:id.original", () => {
  it("rejects an unauthenticated read with 401 before loading the artifact", async () => {
    let loaded = false;
    const res = await call({
      getSessionUserId: () => Promise.resolve(null),
      loadArtifact: () => {
        loaded = true;
        return Promise.resolve(artifact());
      },
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "unauthenticated" });
    // The guard must short-circuit: no row is read for an anonymous caller.
    expect(loaded).toBe(false);
  });

  it("requires the workspace query param once signed in", async () => {
    const res = await call({}, get(""));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      ok: false,
      error: "workspace query param is required",
    });
  });

  it("scopes the lookup to the requested workspace", async () => {
    const seen: Array<{ artifactId: string; workspaceId: string }> = [];
    await call({
      loadArtifact: (artifactId, workspaceId) => {
        seen.push({ artifactId, workspaceId });
        return Promise.resolve(artifact());
      },
    });
    expect(seen).toEqual([{ artifactId: "a1", workspaceId: WORKSPACE_ID }]);
  });

  it("returns 404 when the artifact is absent from that workspace", async () => {
    const res = await call({ loadArtifact: () => Promise.resolve(null) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      ok: false,
      error: "artifact has no original file",
    });
  });

  it("returns 404 when the row kept no original bytes", async () => {
    const res = await call({
      loadArtifact: () => Promise.resolve(artifact({ sourcePath: null })),
    });
    expect(res.status).toBe(404);
  });

  it("refuses a sourcePath that escapes the originals directory", async () => {
    const res = await call({
      loadArtifact: () =>
        Promise.resolve(artifact({ sourcePath: "/etc/passwd" })),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      ok: false,
      error: "artifact has no original file",
    });
  });
});
