import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import {
  type IngestionModelRequest,
  type ResolvedIngestionModels,
  resolveIngestionModels,
} from "@renkonos/ingestion";
import type { AgentToolServices, ToolCtx } from "./types";

/**
 * Preflight the ingestion models before enqueuing from a tool. Mirrors the
 * dashboard guard so MCP/agent callers get an actionable error ("set an
 * embedding/extraction model") instead of silently enqueuing a job that the
 * worker can't complete. A failed workspace lookup degrades to the global
 * defaults (workspace: null) rather than blocking the ingest.
 */
export const preflightIngestionModels = (
  services: AgentToolServices,
  ctx: ToolCtx,
  request: IngestionModelRequest,
): ResultAsync<ResolvedIngestionModels, Error> =>
  services.workspaceRepo
    .findById(ctx.workspaceId)
    .recover(() => okAsync(null))
    .andThen((workspace) =>
      tryAsync(
        resolveIngestionModels({
          llmModelRepo: services.llmModelRepo,
          settings: services.settings,
          workspace,
          request,
        }),
      ),
    )
    .andThen((resolved) =>
      resolved.ok
        ? okAsync(resolved.models)
        : errAsync(new Error(resolved.message)),
    );
