import { resolve, sep } from "node:path";
import type { PodcastEpisode } from "@renkonos/core";
import { podcastOutputPath, podcastsDir } from "@renkonos/podcast";
import { createFileRoute } from "@tanstack/react-router";
import { json } from "~/server/http";
import { getSessionUserId } from "~/server/require-session";
import { getEpisode } from "~/server/services/podcast-runner";

type RouteHandlerCtx = {
  request: Request;
  params: { id: string };
};

/**
 * Server-side seam, mirroring `api/artifacts/$artifactId/original.ts`:
 * production reads through the dashboard repos, tests inject both without a
 * database.
 */
export type PodcastAudioServices = {
  getSessionUserId: (request: Request) => Promise<string | null>;
  loadEpisode: (
    id: string,
    workspaceId: string,
  ) => Promise<PodcastEpisode | null>;
};

export const defaultPodcastAudioServices: PodcastAudioServices = {
  getSessionUserId,
  loadEpisode: getEpisode,
};

/**
 * Streams a finished episode's MP3 bytes for the `<audio>` player.
 *
 * Scoped to the episode's workspace via `?workspace=`, same contract as the
 * artifact-originals route: the episode has to exist *in that workspace* for
 * the bytes to be served, so a bare episode id is no longer a key to the
 * audio. (Workspace *membership* still doesn't exist — #278 §2 — so a signed
 * -in user may name any workspace; this route gets stricter for free when
 * that lands.)
 *
 * Only `succeeded` episodes stream: a `running` row's file is a partial
 * write, and a `failed` one's may not exist at all. Path containment inside
 * `podcastsDir()` is checked before touching the filesystem — `params.id` is
 * caller-supplied and untrusted.
 */
export const createPodcastAudioHandler = (
  services: PodcastAudioServices = defaultPodcastAudioServices,
) =>
  async function handle({
    request,
    params,
  }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { ok: false, error: "unauthenticated" });
    }

    const workspaceId = new URL(request.url).searchParams.get("workspace");
    if (!workspaceId) {
      return json(400, {
        ok: false,
        error: "workspace query param is required",
      });
    }

    const episode = await services.loadEpisode(params.id, workspaceId);
    if (episode?.status !== "succeeded") {
      return json(404, { ok: false, error: "episode not found" });
    }

    const podcastsRoot = resolve(podcastsDir());
    const path = resolve(podcastOutputPath(episode.id));
    if (!path.startsWith(podcastsRoot + sep)) {
      return json(404, { ok: false, error: "episode not found" });
    }

    const file = Bun.file(path);
    return !(await file.exists())
      ? json(404, { ok: false, error: "episode not found" })
      : new Response(file, {
          headers: {
            "content-type": "audio/mpeg",
            "cache-control": "private, max-age=0, must-revalidate",
          },
        });
  };

export const Route = createFileRoute("/api/podcast/$id")({
  server: {
    handlers: {
      GET: createPodcastAudioHandler(),
    },
  },
});
