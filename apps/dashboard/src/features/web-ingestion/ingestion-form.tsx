import { useField, useFormContainer } from "@re-reduced/form/react";
import { useSelect } from "@re-reduced/react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FieldGroup,
} from "@renkonos/ui";
import { Globe, Send } from "lucide-react";
import type { FormEvent } from "react";
import type { IngestionFormValues } from "./form-schema";
import { IngestionFormAdvanced } from "./ingestion-form-advanced";
import { IngestionFormBasicFields } from "./ingestion-form-basic-fields";
import { ingestionForm } from "./ingestion-form-container";
import { ModelGuardAlert } from "./model-guard-alert";
import { useIngestionFormQueries } from "./use-ingestion-form-queries";
import { useIngestionReadiness } from "./use-ingestion-readiness";

type IngestionFormProps = {
  workspaceId: string;
  onSubmit: (values: IngestionFormValues) => Promise<void> | void;
};

export function IngestionForm({ workspaceId, onSubmit }: IngestionFormProps) {
  const {
    embeddingPlaceholder,
    embeddingModelOptions,
    defaultEmbeddingProvider,
  } = useIngestionFormQueries();
  const form = useFormContainer(ingestionForm);
  const canSubmit = useSelect(form, (_s, derived) => derived.canSubmit.value);
  const { value: extractGraph } = useField(form, "extractGraph");
  const readiness = useIngestionReadiness(workspaceId, extractGraph);
  const blocked = readiness.data?.ready === false;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    form.actions.validateForm();
    if (form.$derived.isValid.peek()) void onSubmit(form.get("values"));
  };

  return (
    <Card className="surface-panel overflow-hidden">
      <CardHeader className="border-b border-border/60 bg-secondary/70 pt-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Globe className="size-4 text-primary" aria-hidden />
          Ingest from URL
        </CardTitle>
        <CardDescription>
          Fetch a page or PDF, chunk it, embed, and optionally extract the
          graph.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6">
        <form onSubmit={submit}>
          <FieldGroup>
            <IngestionFormBasicFields form={form} />
            <IngestionFormAdvanced
              form={form}
              embeddingPlaceholder={embeddingPlaceholder}
              embeddingModelOptions={embeddingModelOptions}
              defaultEmbeddingProvider={defaultEmbeddingProvider}
            />
            {blocked && readiness.data?.ready === false && (
              <ModelGuardAlert message={readiness.data.message} />
            )}
            <Button
              type="submit"
              disabled={!canSubmit || blocked}
              className="w-full sm:w-auto"
            >
              <Send data-icon="inline-start" />
              Start ingestion
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
