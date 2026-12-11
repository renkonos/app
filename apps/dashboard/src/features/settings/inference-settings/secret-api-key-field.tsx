import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@renkonos/ui";
import { SecretInput } from "../secret-input";
import {
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "../settings-styles";
import type { SettingsFormApi } from "../use-settings-form";

type SecretApiKeyFieldName =
  | "inference.openrouter.apiKey"
  | "inference.openaiCompatible.apiKey"
  | "inference.claudeCli.apiKey";

type SecretApiKeyFieldProps = {
  form: SettingsFormApi;
  name: SecretApiKeyFieldName;
  description: string;
  reveal: boolean;
  onToggleReveal: () => void;
  /** When true, empty input stores `undefined` instead of `""`. */
  emptyAsUndefined?: boolean;
};

export const SecretApiKeyField = ({
  form,
  name,
  description,
  reveal,
  onToggleReveal,
  emptyAsUndefined = false,
}: SecretApiKeyFieldProps) => (
  <form.Field name={name}>
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          API Key
        </FieldLabel>
        <FieldContent>
          <SecretInput
            id={field.name}
            name={field.name}
            value={field.state.value ?? ""}
            reveal={reveal}
            onToggleReveal={onToggleReveal}
            onChange={(raw) => {
              if (emptyAsUndefined) {
                field.handleChange(raw.trim() || undefined);
                return;
              }
              field.handleChange(raw);
            }}
          />
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            {description}
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);
