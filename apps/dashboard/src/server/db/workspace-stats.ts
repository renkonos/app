import type { ResultAsync } from "@onrails/result";
import { WorkspaceMetricsRepository } from "@renkonos/storage";

export type WorkspaceStats = {
  artifacts: number;
  chunks: number;
  embeddings: number;
  entities: number;
  relations: number;
  databaseSizeBytes: number;
};

export function getStats(
  workspaceId: string,
): ResultAsync<WorkspaceStats, Error> {
  const repo = new WorkspaceMetricsRepository();
  return repo
    .getCountsForWorkspace(workspaceId)
    .andThen((counts) =>
      repo
        .getDatabaseSizeBytes()
        .map((databaseSizeBytes) => ({ ...counts, databaseSizeBytes })),
    );
}
