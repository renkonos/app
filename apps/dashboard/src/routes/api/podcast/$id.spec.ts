import { describe, expect, it } from "bun:test";
import { type PodcastEpisode, PodcastEpisodeSchema } from "@renkonos/core";
import { createPodcastAudioHandler, type PodcastAudioServices } from "./$id";

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const EPISODE_ID = "00000000-0000-4000-8000-0000000000e1";

const episode = (over: Partial<PodcastEpisode> = {}): PodcastEpisode => ({
  ...PodcastEpisodeSchema.parse({
    id: EPISODE_ID,
    workspaceId: WORKSPACE_ID,
    conversationId: null,
    title: "Ingestion pipeline",
    focus: null,
    lengthPreset: "default",
    status: "succeeded",
    stage: "rendering",
    contextOrigin: "conversation",
    turnsDone: 12,
    turnsTotal: 12,
    createdAt: new Date(),
  }),
  ...over,
});

const get = (query = `?workspace=${WORKSPACE_ID}`): Request =>
  new Request(`http://localhost/api/podcast/${EPISODE_ID}${query}`);

const services = (
  over: Partial<PodcastAudioServices> = {},
): PodcastAudioServices => ({
  getSessionUserId: () => Promise.resolve("test-user"),
  loadEpisode: () => Promise.resolve(episode()),
  ...over,
});

const call = (over: Partial<PodcastAudioServices> = {}, request = get()) =>
  createPodcastAudioHandler(services(over))({
    request,
    params: { id: EPISODE_ID },
  });

describe("api.podcast.:id", () => {
  it("rejects an unauthenticated read with 401 before loading the episode", async () => {
    let loaded = false;
    const res = await call({
      getSessionUserId: () => Promise.resolve(null),
      loadEpisode: () => {
        loaded = true;
        return Promise.resolve(episode());
      },
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "unauthenticated" });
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
    const seen: Array<{ id: string; workspaceId: string }> = [];
    await call({
      loadEpisode: (id, workspaceId) => {
        seen.push({ id, workspaceId });
        return Promise.resolve(episode());
      },
    });
    expect(seen).toEqual([{ id: EPISODE_ID, workspaceId: WORKSPACE_ID }]);
  });

  it("returns 404 when the episode belongs to another workspace", async () => {
    const res = await call({ loadEpisode: () => Promise.resolve(null) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, error: "episode not found" });
  });

  it("refuses to stream an episode that hasn't finished rendering", async () => {
    // A `running` row's file is a partial write; serving it would hand the
    // player a truncated MP3.
    const res = await call({
      loadEpisode: () => Promise.resolve(episode({ status: "running" })),
    });
    expect(res.status).toBe(404);
  });

  it("refuses to stream a failed episode", async () => {
    const res = await call({
      loadEpisode: () =>
        Promise.resolve(episode({ status: "failed", error: "render failed" })),
    });
    expect(res.status).toBe(404);
  });

  it("returns 404 when the row exists but its bytes do not", async () => {
    // Path is derived from the id, so this is the on-disk file being gone
    // (pruned podcasts dir, restored database) rather than a bad path.
    const res = await call();
    expect(res.status).toBe(404);
  });
});
