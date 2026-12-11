import type { LlmProvider } from "@renkonos/core";
import { EMBEDDING_DIMENSION } from "@renkonos/core";
import type { LlmModelDto } from "~/server/services";

export function filterEmbeddingModelsForProvider(
  embeddingModelOptions: LlmModelDto[],
  providerValue: LlmProvider,
) {
  const byProvider = embeddingModelOptions.filter(
    (m) => m.provider === providerValue,
  );
  const embeddingOnly = byProvider.filter(
    (m) =>
      (m.role === "embedding" || m.role === "both") &&
      (m.embeddingDim === EMBEDDING_DIMENSION || m.embeddingDim === null),
  );
  return embeddingOnly;
}
