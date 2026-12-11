import { isErr } from "@onrails/result";
import type { LlmModel } from "@renkonos/core";
import { LlmModelRepository } from "@renkonos/storage";
import { withCliStorage } from "./with-cli-storage.ts";

export interface ModelCatalogReport {
  ok: boolean;
  embedding: LlmModel[];
  completion: LlmModel[];
  error?: string;
}

/**
 * Enabled catalog rows for the eval TUI's provider/model pickers — reads the
 * same `llm_models` table the dashboard's own model picker reads (populated
 * by discovery, see packages/inference/model-catalog.ts), so choices reflect
 * what's actually enabled instead of a hand-maintained list that drifts.
 */
export async function loadModelCatalog(): Promise<ModelCatalogReport> {
  const result = await withCliStorage(async () => {
    const repo = new LlmModelRepository();
    const [embeddingResult, completionResult] = await Promise.all([
      repo.list({ role: "embedding", enabled: true }),
      repo.list({ role: "completion", enabled: true }),
    ]);
    if (isErr(embeddingResult)) {
      return {
        ok: false as const,
        embedding: [],
        completion: [],
        error: embeddingResult.error.message,
      };
    }
    if (isErr(completionResult)) {
      return {
        ok: false as const,
        embedding: [],
        completion: [],
        error: completionResult.error.message,
      };
    }
    return {
      ok: true as const,
      embedding: embeddingResult.value,
      completion: completionResult.value,
    };
  });
  return isErr(result)
    ? {
        ok: false,
        embedding: [],
        completion: [],
        error: result.error.message,
      }
    : result.value;
}
