import type { InferenceProviderType } from "@renkonos/core";
import {
  cn,
  Field,
  FieldContent,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import {
  SETTINGS_CONTROL_INTERACTIVE_CLASS,
  SETTINGS_LABEL_CLASS,
} from "../settings-styles";
import type { SettingsFormApi } from "../use-settings-form";

type ProviderFieldName =
  | "inference.completionProvider"
  | "inference.embeddingProvider"
  | "inference.extraction.provider";

type ProviderSelectFieldProps = {
  form: SettingsFormApi;
  fieldName: ProviderFieldName;
  resolvedProvider: InferenceProviderType;
};

export const ProviderSelectField = ({
  form,
  fieldName,
  resolvedProvider,
}: ProviderSelectFieldProps) => (
  <form.Field name={fieldName}>
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          Provider
        </FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value ?? resolvedProvider}
            onValueChange={(value) =>
              field.handleChange(value as InferenceProviderType)
            }
          >
            <SelectTrigger
              className={cn("w-full", SETTINGS_CONTROL_INTERACTIVE_CLASS)}
            >
              <SelectValue placeholder="Select provider…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ollama">Ollama</SelectItem>
              <SelectItem value="openrouter">OpenRouter</SelectItem>
              <SelectItem value="openai-compatible">
                OpenAI-compatible
              </SelectItem>
              {fieldName === "inference.embeddingProvider" ? null : (
                <SelectItem value="claude-cli">Claude CLI</SelectItem>
              )}
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);
