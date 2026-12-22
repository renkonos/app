import { useField } from "@re-reduced/form/react";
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
import type { IngestionFormStore } from "./ingestion-form-container";

type IngestionFormBasicFieldsProps = {
  form: IngestionFormStore;
};

const UrlField = ({ form }: IngestionFormBasicFieldsProps) => {
  const field = useField(form, "url");
  return (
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
            value={field.value}
            onBlur={field.onBlur}
            onChange={(e) => field.onChange(e.target.value)}
            type="url"
            placeholder="https://example.com/research-paper"
            className="border-border/70 bg-card/85 pl-10"
          />
        </div>
        <FieldDescription className="text-xs">
          Public HTTP or HTTPS URL to fetch and index.
        </FieldDescription>
        <FieldError errors={field.error ? [{ message: field.error }] : []} />
      </FieldContent>
    </Field>
  );
};

const TitleField = ({ form }: IngestionFormBasicFieldsProps) => {
  const field = useField(form, "title");
  return (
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
          value={field.value}
          onBlur={field.onBlur}
          onChange={(e) => field.onChange(e.target.value)}
          placeholder="Artifact Title"
          className="border-border/70 bg-card/85"
        />
        <FieldDescription className="text-xs italic">
          Manual identification tag for the artifact.
        </FieldDescription>
      </FieldContent>
    </Field>
  );
};

const GraphField = ({ form }: IngestionFormBasicFieldsProps) => {
  const field = useField(form, "extractGraph");
  return (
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
          checked={field.value}
          onCheckedChange={(c) => field.onChange(c)}
        />
      </FieldContent>
    </Field>
  );
};

export const IngestionFormBasicFields = ({
  form,
}: IngestionFormBasicFieldsProps) => (
  <>
    <UrlField form={form} />

    <TitleField form={form} />

    <GraphField form={form} />
  </>
);
