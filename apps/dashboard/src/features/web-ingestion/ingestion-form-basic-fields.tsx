import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  Switch,
} from "@renkonos/ui";
import { Globe } from "lucide-react";
import type { IngestionFormApi } from "./use-ingestion-form";

type IngestionFormBasicFieldsProps = {
  form: IngestionFormApi;
};

export const IngestionFormBasicFields = ({
  form,
}: IngestionFormBasicFieldsProps) => (
  <>
    <form.Field name="url">
      {(field) => (
        <Field>
          <FieldLabel
            htmlFor={field.name}
            className="font-mono text-[11px] uppercase tracking-widest"
          >
            Source URL
          </FieldLabel>
          <FieldContent>
            <div className="relative">
              <Globe className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground/50" />
              <Input
                id={field.name}
                name={field.name}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                type="url"
                placeholder="https://example.com/research-paper"
                className="border-border/70 bg-card/85 pl-10"
              />
            </div>
            <FieldDescription className="text-xs">
              Public HTTP or HTTPS URL to fetch and index.
            </FieldDescription>
            <FieldError
              errors={field.state.meta.errors.map((e) => ({
                message: String(e),
              }))}
            />
          </FieldContent>
        </Field>
      )}
    </form.Field>

    <form.Field name="title">
      {(field) => (
        <Field>
          <FieldLabel
            htmlFor={field.name}
            className="font-mono text-[11px] uppercase tracking-widest"
          >
            Custom Label (Optional)
          </FieldLabel>
          <FieldContent>
            <Input
              id={field.name}
              name={field.name}
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              placeholder="Artifact Title"
              className="border-border/70 bg-card/85"
            />
            <FieldDescription className="text-xs italic">
              Manual identification tag for the artifact.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    </form.Field>

    <form.Field name="extractGraph">
      {(field) => (
        <Field>
          <FieldContent className="flex flex-row items-center justify-between gap-4 rounded-lg border border-border/60 bg-secondary/75 p-3">
            <div className="space-y-1">
              <FieldLabel
                htmlFor={field.name}
                className="font-mono text-[11px] uppercase tracking-widest"
              >
                Extract Graph
              </FieldLabel>
              <FieldDescription className="text-xs italic">
                Identify entities and relations (default on). Adds ~10–30s per
                chunk; turn off for faster, search-only ingestion.
              </FieldDescription>
            </div>
            <Switch
              id={field.name}
              checked={field.state.value}
              onCheckedChange={(c) => field.handleChange(c)}
            />
          </FieldContent>
        </Field>
      )}
    </form.Field>
  </>
);
