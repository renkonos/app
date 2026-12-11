import type { Settings, Workspace } from "@renkonos/core";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import {
  SETTINGS_CONTROL_CLASS,
  SETTINGS_CONTROL_INTERACTIVE_CLASS,
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "./settings-styles";
import type { SettingsFormApi } from "./use-settings-form";

const capitalize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

type SettingsTextFieldProps = {
  form: SettingsFormApi;
  name: "databaseUrl" | "mcpPort" | "apiKey";
  label: string;
  description: string;
  type?: "text" | "password" | "number";
};

export const SettingsTextField = ({
  form,
  name,
  label,
  description,
  type = "text",
}: SettingsTextFieldProps) => (
  <form.Field name={name}>
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          {label}
        </FieldLabel>
        <FieldContent>
          <Input
            id={field.name}
            name={field.name}
            type={type}
            inputMode={type === "number" ? "numeric" : undefined}
            value={field.state.value ?? ""}
            onBlur={field.handleBlur}
            onChange={(e) => {
              const raw = e.target.value;
              // An emptied number field must not silently become 0; leave it
              // undefined so schema validation/defaults decide on save.
              field.handleChange(
                type === "number"
                  ? raw.trim() === ""
                    ? (undefined as unknown as number)
                    : Number(raw)
                  : raw,
              );
            }}
            autoComplete="off"
            spellCheck={false}
            className={SETTINGS_CONTROL_CLASS}
          />
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            {description}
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
);

type DefaultWorkspaceFieldProps = {
  form: SettingsFormApi;
  workspaces: Workspace[];
};

export const DefaultWorkspaceField = ({
  form,
  workspaces,
}: DefaultWorkspaceFieldProps) => (
  <form.Field name="defaultWorkspaceId">
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          Default workspace
        </FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(value) => {
              if (value) field.handleChange(value);
            }}
          >
            <SelectTrigger
              id={field.name}
              className={SETTINGS_CONTROL_INTERACTIVE_CLASS}
            >
              <SelectValue placeholder="Select workspace" />
            </SelectTrigger>
            <SelectContent>
              {workspaces.map((w) => (
                <SelectItem key={w.id} value={w.id}>
                  {w.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            Workspace used when the URL and cookie omit a selection.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type SettingsSelectFieldProps = {
  form: SettingsFormApi;
  name: "logLevel";
  label: string;
  description: string;
  placeholder: string;
  options: readonly Settings["logLevel"][];
};

export const SettingsSelectField = ({
  form,
  name,
  label,
  description,
  placeholder,
  options,
}: SettingsSelectFieldProps) => (
  <form.Field name={name}>
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          {label}
        </FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(value) => {
              const next = options.find((option) => option === value);
              if (next) field.handleChange(next);
            }}
          >
            <SelectTrigger
              id={field.name}
              className={SETTINGS_CONTROL_INTERACTIVE_CLASS}
            >
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option} value={option}>
                  {capitalize(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            {description}
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);
