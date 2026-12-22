import { useField } from "@re-reduced/form/react";
import type { LlmProvider } from "@renkonos/core";
import type { LlmModelDto } from "~/server/services";
import { IngestionEmbeddingModelField } from "./ingestion-embedding-model-field";
import { IngestionEmbeddingProviderField } from "./ingestion-embedding-provider-field";
import type { IngestionFormStore } from "./ingestion-form-container";

type IngestionEmbeddingOverrideFieldsProps = {
  form: IngestionFormStore;
  embeddingPlaceholder: string;
  embeddingModelOptions: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
};

export function IngestionEmbeddingOverrideFields({
  form,
  embeddingPlaceholder,
  embeddingModelOptions,
  defaultEmbeddingProvider,
}: IngestionEmbeddingOverrideFieldsProps) {
  const { value: provider } = useField(form, "embeddingProvider");
  const resolvedProvider = provider ?? defaultEmbeddingProvider;

  return (
    <>
      <IngestionEmbeddingProviderField
        form={form}
        embeddingModelOptions={embeddingModelOptions}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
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
