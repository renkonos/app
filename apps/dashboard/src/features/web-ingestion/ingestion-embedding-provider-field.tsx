import type { LlmProvider } from "@renkonos/core";
import {
  Field,
  FieldContent,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import { filterEmbeddingModelsForProvider } from "~/lib/embedding-models";
import type { LlmModelDto } from "~/server/services";
import type { IngestionFormApi } from "./use-ingestion-form";

type IngestionEmbeddingProviderFieldProps = {
  form: IngestionFormApi;
  embeddingModelOptions: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
  model: string | undefined;
};

export const IngestionEmbeddingProviderField = ({
  form,
  embeddingModelOptions,
  defaultEmbeddingProvider,
  model,
}: IngestionEmbeddingProviderFieldProps) => (
  <form.Field name="embeddingProvider">
    {(field) => (
      <Field>
        <FieldLabel
          htmlFor={field.name}
          className="font-mono text-[11px] uppercase tracking-widest"
        >
          Embedding Provider
        </FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value ?? "__inherit__"}
            onValueChange={(value) => {
              const nextProvider =
                value === "__inherit__"
                  ? defaultEmbeddingProvider
                  : (value as LlmProvider);
              const nextOptions = filterEmbeddingModelsForProvider(
                embeddingModelOptions,
                nextProvider,
              );
              field.handleChange(
                value === "__inherit__" ? undefined : (value as LlmProvider),
              );
              if (model && !nextOptions.some((m) => m.modelId === model)) {
                form.setFieldValue("embeddingModel", undefined);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full border-border/70 bg-card/85 font-mono text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__inherit__">
                Use workspace default ({defaultEmbeddingProvider})
              </SelectItem>
              <SelectItem value="ollama">ollama</SelectItem>
              <SelectItem value="openrouter">openrouter</SelectItem>
              <SelectItem value="openai-compatible">
                openai-compatible
              </SelectItem>
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);
