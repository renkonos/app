import { useField } from "@re-reduced/form/react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
} from "@renkonos/ui";
import type { IngestionFormStore } from "./ingestion-form-container";

type IngestionFormChunkFieldsProps = {
  form: IngestionFormStore;
};

const ChunkSizeField = ({ form }: IngestionFormChunkFieldsProps) => {
  const field = useField(form, "chunkSize");
  return (
    <Field>
      <FieldLabel
        htmlFor={field.name}
        className="font-mono text-[11px] uppercase tracking-widest"
      >
        Chunk Size
      </FieldLabel>
      <FieldContent>
        <Input
          id={field.name}
          name={field.name}
          value={field.value ?? ""}
          onBlur={field.onBlur}
          onChange={(e) =>
            field.onChange(
              e.target.value === "" ? undefined : Number(e.target.value),
            )
          }
          type="number"
          inputMode="numeric"
          min={1}
          placeholder="1000"
          className="border-border/70 bg-card/85"
        />
        <FieldDescription className="text-xs italic">
          Characters per chunk. Default 1000.
        </FieldDescription>
        <FieldError errors={field.error ? [{ message: field.error }] : []} />
      </FieldContent>
    </Field>
  );
};

const ChunkOverlapField = ({ form }: IngestionFormChunkFieldsProps) => {
  const field = useField(form, "chunkOverlap");
  return (
    <Field>
      <FieldLabel
        htmlFor={field.name}
        className="font-mono text-[11px] uppercase tracking-widest"
      >
        Chunk Overlap
      </FieldLabel>
      <FieldContent>
        <Input
          id={field.name}
          name={field.name}
          value={field.value ?? ""}
          onBlur={field.onBlur}
          onChange={(e) =>
            field.onChange(
              e.target.value === "" ? undefined : Number(e.target.value),
            )
          }
          type="number"
          inputMode="numeric"
          min={0}
          placeholder="200"
          className="border-border/70 bg-card/85"
        />
        <FieldDescription className="text-xs italic">
          Char overlap between chunks. Default 200; must be smaller than chunk
          size.
        </FieldDescription>
        <FieldError errors={field.error ? [{ message: field.error }] : []} />
      </FieldContent>
    </Field>
  );
};

export const IngestionFormChunkFields = ({
  form,
}: IngestionFormChunkFieldsProps) => (
  <div className="grid gap-3 sm:grid-cols-2">
    <ChunkSizeField form={form} />

    <ChunkOverlapField form={form} />
  </div>
);
