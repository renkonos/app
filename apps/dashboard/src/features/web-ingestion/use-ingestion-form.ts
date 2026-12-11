import { useForm } from "@tanstack/react-form";
import { type IngestionFormValues, validateIngestion } from "./form-schema";

export const useIngestionForm = (
  onSubmit: (values: IngestionFormValues) => Promise<void> | void,
) =>
  useForm({
    defaultValues: {
      url: "",
      title: "",
      extractGraph: true,
      chunkSize: undefined,
      chunkOverlap: undefined,
      embeddingProvider: undefined,
      embeddingModel: undefined,
    } as IngestionFormValues,
    validators: { onChange: validateIngestion },
    onSubmit: async ({ value }) => {
      await onSubmit(value);
    },
  });

export type IngestionFormApi = ReturnType<typeof useIngestionForm>;
