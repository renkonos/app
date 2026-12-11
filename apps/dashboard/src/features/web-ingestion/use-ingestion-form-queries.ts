import type { LlmProvider } from "@renkonos/core";
import { useQuery } from "@tanstack/react-query";
import { fetchServerList } from "~/server/response";
import { getSettings, listLlmModels } from "~/server/services";
import {
  embeddingModelPlaceholder,
  resolveEmbeddingProvider,
} from "./embedding-provider-display";

export function useIngestionFormQueries() {
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => getSettings(),
    staleTime: 60_000,
  });
  const embeddingProvider = resolveEmbeddingProvider(settings.data?.inference);
  const embeddingPlaceholder = embeddingModelPlaceholder(
    settings.data?.inference,
  );
  const models = useQuery({
    queryKey: ["llm-models", "all-for-ingestion-overrides"],
    queryFn: () => fetchServerList(() => listLlmModels({ data: {} })),
    staleTime: 60_000,
    enabled: Boolean(settings.data),
  });
  const embeddingModelOptions = (models.data ?? []).filter((m) => m.enabled);

  return {
    embeddingPlaceholder,
    embeddingModelOptions,
    defaultEmbeddingProvider: embeddingProvider as LlmProvider,
  };
}
