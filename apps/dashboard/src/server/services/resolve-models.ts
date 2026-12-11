import {
  type IngestionModelRequest,
  type ResolveIngestionModelsResult,
  resolveIngestionModels,
} from "@renkonos/ingestion";
import { getDashboardServices } from "~/server/agent/services";

/**
 * Shared preflight: load the workspace (when it exists) and run the shared
 * model resolver. Used by the ingestion server fns and the multipart upload
 * route.
 *
 * Lives outside the `~/server/services` barrel on purpose: this is a plain
 * exported function (not a createServerFn), so the TanStack Start client
 * transform cannot strip it. When it lived in `ingestion.ts`, the barrel
 * import from client loaders kept its `getDashboardServices` reference
 * alive and dragged the entire server graph (storage, drizzle, `bun`)
 * into the browser bundle, failing the build.
 */
export async function resolveModelsForWorkspace(
  workspaceId: string,
  request: IngestionModelRequest = {},
): Promise<ResolveIngestionModelsResult> {
  const { llmModelRepo, settings, toolServices } = await getDashboardServices();
  const workspace = await toolServices.workspaceRepo
    .findById(workspaceId)
    .unwrapOr(null);
  return resolveIngestionModels({ llmModelRepo, settings, workspace, request });
}
