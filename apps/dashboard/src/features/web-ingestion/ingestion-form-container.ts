import { defineFormContainer, type FormStoreOf } from "@re-reduced/form/react";
import { type IngestionFormValues, ingestionSchema } from "./form-schema";

const DEFAULT_VALUES: IngestionFormValues = {
  url: "",
  title: "",
  extractGraph: true,
  chunkSize: undefined,
  chunkOverlap: undefined,
  embeddingProvider: undefined,
  embeddingModel: undefined,
};

/**
 * Single-URL ingestion form. The page owns the enqueue mutation, so the form
 * has no `onSubmit`: callers run `validateForm()` and then read `values`.
 */
export const ingestionForm = defineFormContainer("ingestion-form", {
  defaultValues: DEFAULT_VALUES,
  validators: { onChange: ingestionSchema },
});

export type IngestionFormStore = FormStoreOf<typeof ingestionForm>;
