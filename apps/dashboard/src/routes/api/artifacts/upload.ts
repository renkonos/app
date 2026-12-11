import { mkdir, rm } from "node:fs/promises";
import { type InferenceProviderType, logger } from "@renkonos/core";
import {
  MAX_UPLOAD_BYTES,
  uploadStagingPath,
  uploadsDir,
} from "@renkonos/core/uploads";
import type { IngestionJobRepository } from "@renkonos/storage";
import { createFileRoute } from "@tanstack/react-router";
import { getDashboardServices } from "~/server/agent/services";
import { json } from "~/server/http";
import { getSessionUserId } from "~/server/require-session";
import type {
  UploadArtifactsResult,
  UploadItemResult,
} from "~/server/services/dto";
import { resolveModelsForWorkspace } from "~/server/services/resolve-models";

const MAX_UPLOAD_MIB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));

type ResolvedModels = {
  embeddingModel: string;
  extractionModel?: string;
  extractionProvider?: InferenceProviderType;
};

type StageContext = {
  workspaceId: string;
  extractGraph: boolean;
  models: ResolvedModels;
  ingestionJobRepo: IngestionJobRepository;
  /** Glob patterns applied by the zip expander to entries within an archive. */
  excludeGlobs?: string[];
};

type RouteHandlerCtx = { request: Request };

/**
 * Server-side seam for the upload route. Only the session lookup is injected:
 * everything past the signed-in check needs a real database anyway, so the
 * remaining paths belong to the integration tier.
 */
export type UploadArtifactsServices = {
  getSessionUserId: (request: Request) => Promise<string | null>;
};

export const defaultUploadArtifactsServices: UploadArtifactsServices = {
  getSessionUserId,
};

const ZIP_MIME_TYPES = new Set([
  "application/zip",
  "application/x-zip-compressed",
]);

const isZipFile = (file: File): boolean =>
  ZIP_MIME_TYPES.has(file.type) || /\.zip$/i.test(file.name);

function enqueueInputFor(
  file: File,
  filename: string,
  uploadPath: string,
  ctx: StageContext,
) {
  const shared = {
    uploadPath,
    filename,
    byteSize: file.size,
    extractGraph: ctx.extractGraph,
    embeddingModel: ctx.models.embeddingModel,
    extractionModel: ctx.models.extractionModel,
    extractionProvider: ctx.models.extractionProvider,
  };
  return isZipFile(file)
    ? { kind: "zip" as const, ...shared, excludeGlobs: ctx.excludeGlobs }
    : {
        kind: "upload" as const,
        ...shared,
        mimeType: file.type || "",
        // Event time for a dragged-in file is when it was written, not when
        // it was dragged in (issue #250). Browsers report 0 when they don't
        // know, which is not a date.
        ...(file.lastModified
          ? { lastModifiedAt: new Date(file.lastModified) }
          : {}),
      };
}

async function stageAndEnqueue(
  file: File,
  ctx: StageContext,
): Promise<UploadItemResult> {
  const filename = file.name || "upload";
  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      filename,
      message: `File exceeds the ${MAX_UPLOAD_MIB} MiB upload limit`,
    };
  }
  if (file.size === 0) {
    return { ok: false, filename, message: "File is empty" };
  }

  const uploadPath = uploadStagingPath(crypto.randomUUID());
  try {
    await mkdir(uploadsDir(), { recursive: true });
    await Bun.write(uploadPath, await file.arrayBuffer());
  } catch (error) {
    return {
      ok: false,
      filename,
      message: error instanceof Error ? error.message : "Failed to stage file",
    };
  }

  const result = await ctx.ingestionJobRepo
    .enqueue({
      workspaceId: ctx.workspaceId,
      input: enqueueInputFor(file, filename, uploadPath, ctx),
    })
    .match<UploadItemResult>(
      ({ job, deduped }) => ({
        ok: true,
        filename,
        jobId: job.id,
        status: job.status,
        deduped,
      }),
      (error) => ({ ok: false, filename, message: error.message }),
    );

  // Enqueue failed → drop the orphaned staged bytes.
  if (!result.ok) await rm(uploadPath, { force: true }).catch(() => {});
  return result;
}

/**
 * Multipart upload endpoint for manual artifacts. Preflights models once
 * (whole batch rejected if unset), then stages each file's bytes under the
 * instance home and enqueues a `kind:"upload"` job (the worker extracts +
 * ingests). Returns per-file results.
 *
 * Signed-in check first: the route-guard redirect only protects pages, so
 * without this an unauthenticated POST writes artifacts into any workspace.
 * This is authentication only — a signed-in user may still target any
 * workspace (issue #278 §2).
 */
export const createUploadArtifactsHandler = (
  services: UploadArtifactsServices,
) =>
  async function handle({ request }: RouteHandlerCtx): Promise<Response> {
    if (!(await services.getSessionUserId(request))) {
      return json(401, { ok: false, error: "unauthenticated" });
    }
    const form = await request.formData().catch(() => null);
    if (!form) return json(400, { ok: false, error: "invalid_form_data" });

    const workspaceId = String(form.get("workspaceId") ?? "");
    const extractGraph = form.get("extractGraph") === "true";
    const excludeGlobsRaw = form.get("excludeGlobs");
    const excludeGlobs =
      typeof excludeGlobsRaw === "string"
        ? excludeGlobsRaw
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : undefined;
    const files = form
      .getAll("file")
      .filter((f): f is File => f instanceof File);
    if (!workspaceId || files.length === 0) {
      return json(400, {
        ok: false,
        error: "workspaceId and at least one file are required",
      });
    }

    const resolved = await resolveModelsForWorkspace(workspaceId, {
      extractGraph,
    });
    if (!resolved.ok) {
      return json(200, {
        ok: false,
        error: { code: resolved.code, message: resolved.message },
      } satisfies UploadArtifactsResult);
    }

    const { ingestionJobRepo } = await getDashboardServices();
    const ctx: StageContext = {
      workspaceId,
      extractGraph,
      models: resolved.models,
      ingestionJobRepo,
      excludeGlobs,
    };
    const results: UploadItemResult[] = [];
    for (const file of files) {
      results.push(await stageAndEnqueue(file, ctx));
    }
    logger.info(
      { workspaceId, files: files.length, extractGraph },
      "api.artifacts.upload enqueued",
    );
    return json(200, { ok: true, results } satisfies UploadArtifactsResult);
  };

export const Route = createFileRoute("/api/artifacts/upload")({
  server: {
    handlers: {
      POST: createUploadArtifactsHandler(defaultUploadArtifactsServices),
    },
  },
});
