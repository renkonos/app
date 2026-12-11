import type { LlmProvider } from "@renkonos/core";
import { ChevronDown } from "lucide-react";
import type { LlmModelDto } from "~/server/services";
import { IngestionEmbeddingOverrideFields } from "./ingestion-embedding-override-fields";
import { IngestionFormChunkFields } from "./ingestion-form-chunk-fields";
import type { IngestionFormApi } from "./use-ingestion-form";

type IngestionFormAdvancedProps = {
  form: IngestionFormApi;
  embeddingPlaceholder: string;
  embeddingModelOptions: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
};

export const IngestionFormAdvanced = ({
  form,
  embeddingPlaceholder,
  embeddingModelOptions,
  defaultEmbeddingProvider,
}: IngestionFormAdvancedProps) => (
  <details className="group rounded-lg border border-border/60 bg-secondary/70 [&[open]>summary>svg]:rotate-180">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3 font-mono text-[11px] uppercase tracking-widest text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden">
      <span>Advanced — Pipeline Overrides</span>
      <ChevronDown
        className="size-3.5 shrink-0 transition-transform"
        aria-hidden
      />
    </summary>
    <div className="space-y-4 border-t border-border/60 p-3">
      <IngestionFormChunkFields form={form} />
      <form.Subscribe
        selector={(state) => ({
          provider: state.values.embeddingProvider,
          model: state.values.embeddingModel,
        })}
      >
        {({ provider, model }) => (
          <IngestionEmbeddingOverrideFields
            form={form}
            embeddingPlaceholder={embeddingPlaceholder}
            embeddingModelOptions={embeddingModelOptions}
            defaultEmbeddingProvider={defaultEmbeddingProvider}
            provider={provider}
            model={model}
          />
        )}
      </form.Subscribe>
    </div>
  </details>
);
