import { useQuery } from "@tanstack/react-query";
import { fetchServerValue } from "~/server/response";
import {
  checkIngestionModels,
  type IngestionModelReadiness,
} from "~/server/services";

const READY: IngestionModelReadiness = { ready: true };

/**
 * Pre-click guard shared by the single + batch ingest forms. Queries the
 * shared resolver (no enqueue) so the form can disable submit and show a hint
 * when embedding/extraction models are unset. Falls open (`ready: true`) on a
 * fetch failure — the server still enforces at enqueue time.
 */
export const useIngestionReadiness = (
  workspaceId: string,
  extractGraph: boolean,
) =>
  useQuery({
    queryKey: ["ingestionReadiness", workspaceId, extractGraph],
    queryFn: () =>
      fetchServerValue<IngestionModelReadiness>(
        () => checkIngestionModels({ data: { workspaceId, extractGraph } }),
        READY,
      ),
    staleTime: 30_000,
  });

type ReadinessLike = { data?: IngestionModelReadiness };

/** True when the readiness check resolved to a hard block. */
export const isIngestionBlocked = (readiness: ReadinessLike): boolean =>
  readiness.data?.ready === false;

/** Readiness block message when present, otherwise the panel's own fallback. */
export const guardMessageOf = (
  readiness: ReadinessLike,
  fallback: string | null,
): string | null =>
  readiness.data?.ready === false ? readiness.data.message : fallback;
