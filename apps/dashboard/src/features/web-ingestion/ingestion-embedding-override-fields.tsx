import type { LlmProvider } from "@renkonos/core";
import type { LlmModelDto } from "~/server/services";
import { IngestionEmbeddingModelField } from "./ingestion-embedding-model-field";
import { IngestionEmbeddingProviderField } from "./ingestion-embedding-provider-field";
import type { IngestionFormApi } from "./use-ingestion-form";

type IngestionEmbeddingOverrideFieldsProps = {
  form: IngestionFormApi;
  embeddingPlaceholder: string;
  embeddingModelOptions: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
  provider: LlmProvider | undefined;
  model: string | undefined;
};

export function IngestionEmbeddingOverrideFields({
  form,
  embeddingPlaceholder,
  embeddingModelOptions,
  defaultEmbeddingProvider,
  provider,
  model,
}: IngestionEmbeddingOverrideFieldsProps) {
  const resolvedProvider = provider ?? defaultEmbeddingProvider;

  return (
    <>
      <IngestionEmbeddingProviderField
        form={form}
        embeddingModelOptions={embeddingModelOptions}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
        model={model}
      />
      <IngestionEmbeddingModelField
        key={resolvedProvider}
        form={form}
        embeddingPlaceholder={embeddingPlaceholder}
        embeddingModelOptions={embeddingModelOptions}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
        provider={provider}
      />
    </>
  );
}
