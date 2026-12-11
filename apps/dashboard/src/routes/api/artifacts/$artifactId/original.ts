import { resolve, sep } from "node:path";
import type { Artifact } from "@renkonos/core";
import { originalsDir } from "@renkonos/core/uploads";
import { createFileRoute } from "@tanstack/react-router";
import { getDashboardServices } from "~/server/agent/services";
import { json } from "~/server/http";
import { getSessionUserId } from "~/server/require-session";

type RouteHandlerCtx = {
  request: Request;
  params: { artifactId: string };
};

/**
 * Server-side seam for the originals route. Production reads the artifact
 * through the dashboard repos; tests inject both without a database.
 */
export type ArtifactOriginalServices = {
  getSessionUserId: (request: Request) => Promise<string | null>;
  loadArtifact: (
    artifactId: string,
    workspaceId: string,
  ) => Promise<Artifact | null>;
};

const loadArtifact = async (
  artifactId: string,
  workspaceId: string,
): Promise<Artifact | null> => {
  const { artifactRepo } = await getDashboardServices();
  return artifactRepo.findById(artifactId, workspaceId).unwrapOr(null);
};

export const defaultArtifactOriginalServices: ArtifactOriginalServices = {
  getSessionUserId,
  loadArtifact,
};

const EXT_BY_MIME: Record<string, string> = {
  "application/pdf": "pdf",
  "text/markdown": "md",
};

/** `inline`/`attachment` filename derived from the artifact title — quotes and
 * control characters stripped so the header stays well-formed. */
function dispositionFilename(title: string, mimeType: string | null): string {
  const base =
    title
      .replace(/[/\\"\p{Cc}]+/gu, " ")
      .trim()
      .slice(0, 120) || "original";
  const ext = (mimeType && EXT_BY_MIME[mimeType]) ?? "bin";
  return `${base}.${ext}`;
}

/**
 * Streams an artifact's persisted original bytes (#197) — the PDF viewer
 * fetches it inline; `?download=1` flips to attachment. The stored
 * `sourcePath` must resolve inside `originalsDir()`; anything else (legacy
 * rows, tampered data) is treated as not found.
 *
 * Signed-in check first: the route-guard redirect only protects pages, so
 * without this an unauthenticated GET streams document bytes to anyone who
 * can guess an artifact + workspace id. This is authentication only — a
 * signed-in user may still read any workspace (issue #278 §2).
 */
export const createArtifactOriginalHandler = (
  services: ArtifactOriginalServices,
) =>
  async function handle({
    request,
    params,
  }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { ok: false, error: "unauthenticated" });
    }
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get("workspace");
    if (!workspaceId) {
      return json(400, {
        ok: false,
        error: "workspace query param is required",
      });
    }

    const artifact = await services.loadArtifact(
      params.artifactId,
      workspaceId,
    );
    if (!artifact?.sourcePath) {
      return json(404, { ok: false, error: "artifact has no original file" });
    }

    const originalsRoot = resolve(originalsDir());
    const path = resolve(artifact.sourcePath);
    if (!path.startsWith(originalsRoot + sep)) {
      return json(404, { ok: false, error: "artifact has no original file" });
    }
    const file = Bun.file(path);
    if (!(await file.exists())) {
      return json(404, {
        ok: false,
        error: "original file is missing on disk",
      });
    }

    const disposition = url.searchParams.get("download")
      ? "attachment"
      : "inline";
    return new Response(file, {
      headers: {
        "content-type": artifact.mimeType ?? "application/octet-stream",
        "content-disposition": `${disposition}; filename="${dispositionFilename(artifact.title, artifact.mimeType)}"`,
        "cache-control": "private, max-age=0, must-revalidate",
      },
    });
  };

export const Route = createFileRoute("/api/artifacts/$artifactId/original")({
  server: {
    handlers: {
      GET: createArtifactOriginalHandler(defaultArtifactOriginalServices),
    },
  },
});
