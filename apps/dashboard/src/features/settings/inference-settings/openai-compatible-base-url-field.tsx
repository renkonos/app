import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
} from "@renkonos/ui";
import {
  SETTINGS_CONTROL_CLASS,
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "../settings-styles";
import type { SettingsFormApi } from "../use-settings-form";

type OpenAiCompatibleBaseUrlFieldProps = {
  form: SettingsFormApi;
};

export const OpenAiCompatibleBaseUrlField = ({
  form,
}: OpenAiCompatibleBaseUrlFieldProps) => (
  <form.Field name="inference.openaiCompatible.baseUrl">
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          Base URL
        </FieldLabel>
        <FieldContent>
          <Input
            id={field.name}
            name={field.name}
            value={field.state.value ?? ""}
            placeholder="http://localhost:8000/v1"
            onBlur={field.handleBlur}
            onChange={(e) =>
              field.handleChange(e.target.value.trim() || undefined)
            }
            className={SETTINGS_CONTROL_CLASS}
          />
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            OpenAI-compatible API root, including the `/v1` suffix.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);
