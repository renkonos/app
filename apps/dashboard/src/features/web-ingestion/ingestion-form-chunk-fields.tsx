import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
} from "@renkonos/ui";
import type { IngestionFormApi } from "./use-ingestion-form";

type IngestionFormChunkFieldsProps = {
  form: IngestionFormApi;
};

export const IngestionFormChunkFields = ({
  form,
}: IngestionFormChunkFieldsProps) => (
  <div className="grid gap-3 sm:grid-cols-2">
    <form.Field name="chunkSize">
      {(field) => (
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
              value={field.state.value ?? ""}
              onBlur={field.handleBlur}
              onChange={(e) =>
                field.handleChange(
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
            <FieldError
              errors={field.state.meta.errors.map((e) => ({
                message: String(e),
              }))}
            />
          </FieldContent>
        </Field>
      )}
    </form.Field>

    <form.Field name="chunkOverlap">
      {(field) => (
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
              value={field.state.value ?? ""}
              onBlur={field.handleBlur}
              onChange={(e) =>
                field.handleChange(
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
              Char overlap between chunks. Default 200; must be smaller than
              chunk size.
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
  </div>
);
