import { Field, FieldContent, FieldLabel, Input } from "@renkonos/ui";

type AuthFieldProps = {
  id: string;
  label: string;
  type: "text" | "email" | "password";
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  autoFocus?: boolean;
};

export const AuthField = ({
  id,
  label,
  type,
  value,
  onChange,
  autoComplete,
  autoFocus,
}: AuthFieldProps) => (
  <Field>
    <FieldLabel
      htmlFor={id}
      className="font-mono text-[10px] text-muted-foreground uppercase tracking-widest"
    >
      {label}
    </FieldLabel>
    <FieldContent>
      <Input
        id={id}
        name={id}
        type={type}
        value={value}
        required
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 border-border/50 bg-muted/40 transition-colors focus-visible:border-primary/50"
      />
    </FieldContent>
  </Field>
);
