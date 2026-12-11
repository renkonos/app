import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FieldGroup,
  RenkonSpinner,
} from "@renkonos/ui";
import { useStore } from "@tanstack/react-form";
import { Globe, Send } from "lucide-react";
import type { IngestionFormValues } from "./form-schema";
import { IngestionFormAdvanced } from "./ingestion-form-advanced";
import { IngestionFormBasicFields } from "./ingestion-form-basic-fields";
import { ModelGuardAlert } from "./model-guard-alert";
import { useIngestionForm } from "./use-ingestion-form";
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
  const form = useIngestionForm(onSubmit);
  const extractGraph = useStore(
    form.store,
    (state) => state.values.extractGraph,
  );
  const readiness = useIngestionReadiness(workspaceId, extractGraph);
  const blocked = readiness.data?.ready === false;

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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
        >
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
            <form.Subscribe
              selector={(state) => [state.canSubmit, state.isSubmitting]}
            >
              {([canSubmit, isSubmitting]) => (
                <Button
                  type="submit"
                  disabled={!canSubmit || isSubmitting || blocked}
                  className="w-full sm:w-auto"
                >
                  {isSubmitting ? (
                    <RenkonSpinner data-icon="inline-start" />
                  ) : (
                    <Send data-icon="inline-start" />
                  )}
                  Start ingestion
                </Button>
              )}
            </form.Subscribe>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
