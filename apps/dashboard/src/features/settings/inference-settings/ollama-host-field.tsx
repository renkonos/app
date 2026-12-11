import { Field, FieldContent, FieldLabel, Input } from "@renkonos/ui";
import {
  SETTINGS_CONTROL_CLASS,
  SETTINGS_LABEL_CLASS,
} from "../settings-styles";
import type { SettingsFormApi } from "../use-settings-form";

type OllamaHostFieldProps = {
  form: SettingsFormApi;
};

export const OllamaHostField = ({ form }: OllamaHostFieldProps) => (
  <form.Field name="inference.ollama.host">
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          Ollama Host
        </FieldLabel>
        <FieldContent>
          <Input
            id={field.name}
            name={field.name}
            value={field.state.value ?? ""}
            onChange={(e) => field.handleChange(e.target.value)}
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="http://localhost:11434"
            className={SETTINGS_CONTROL_CLASS}
          />
        </FieldContent>
      </Field>
    )}
  </form.Field>
);
