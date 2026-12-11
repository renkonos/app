import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Switch,
} from "@renkonos/ui";

export const MONO_LABEL = "font-mono text-[11px] uppercase tracking-widest";

type ExtractGraphFieldProps = {
  id: string;
  checked: boolean;
  onChange: (value: boolean) => void;
};

/** Shared "Extract Graph" switch used by the batch and upload panels. */
export const ExtractGraphField = ({
  id,
  checked,
  onChange,
}: ExtractGraphFieldProps) => (
  <Field>
    <FieldContent className="flex flex-row items-center justify-between gap-4 rounded-lg border border-border/60 bg-secondary/75 p-3">
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={id} className={MONO_LABEL}>
          Extract Graph
        </FieldLabel>
        <FieldDescription className="text-xs italic">
          Identify entities and relations. Adds ~10–30s per chunk; off is
          faster, search-only.
        </FieldDescription>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </FieldContent>
  </Field>
);
