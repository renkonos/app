import type { LongMemEvalVariant, RecordedEvalSuite } from "@renkonos/core";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
  META_LABEL_CLASSES,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import type { LlmModelDto } from "~/server/services";
import type { LongmemevalMode } from "./eval-run-form-schema";
import type { EvalRunFormApi } from "./use-eval-run-form";

const fieldLabelClass = META_LABEL_CLASSES;
const triggerClass = "w-full";

type SuiteFieldProps = {
  form: EvalRunFormApi;
  disabled: boolean;
  options: { value: RecordedEvalSuite; label: string }[];
};

export const SuiteField = ({ form, disabled, options }: SuiteFieldProps) => (
  <form.Field name="suite">
    {(field) => (
      <Field>
        <FieldLabel className={fieldLabelClass}>Suite</FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(v) => {
              if (v) field.handleChange(v as RecordedEvalSuite);
            }}
            disabled={disabled}
          >
            <SelectTrigger className={triggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type TargetEnvFieldProps = {
  form: EvalRunFormApi;
  disabled: boolean;
};

export const TargetEnvField = ({ form, disabled }: TargetEnvFieldProps) => (
  <form.Field name="targetEnv">
    {(field) => (
      <Field>
        <FieldLabel className={fieldLabelClass}>targetEnv</FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(v) => {
              if (v === "dev" || v === "prod") {
                field.handleChange(v);
                form.setFieldValue("forceTargetEnv", false);
              }
            }}
            disabled={disabled}
          >
            <SelectTrigger className={triggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="dev">dev</SelectItem>
              <SelectItem value="prod">prod</SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription>
            Label only — does not switch databases.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type ConcurrencyFieldProps = {
  form: EvalRunFormApi;
  disabled: boolean;
};

export const ConcurrencyField = ({ form, disabled }: ConcurrencyFieldProps) => (
  <form.Field name="concurrency">
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={fieldLabelClass}>
          Concurrency
        </FieldLabel>
        <FieldContent>
          <Input
            id={field.name}
            type="number"
            min={1}
            max={64}
            value={field.state.value}
            disabled={disabled}
            className="font-mono text-xs"
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n >= 1) {
                field.handleChange(Math.min(64, n));
              }
            }}
          />
          <FieldDescription>
            Local GPU: keep at 1–2 or providers hang.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type LongmemevalVariantFieldProps = {
  form: EvalRunFormApi;
  disabled: boolean;
  sSubsetAvailable: boolean;
};

export const LongmemevalVariantField = ({
  form,
  disabled,
  sSubsetAvailable,
}: LongmemevalVariantFieldProps) => (
  <form.Field name="longmemevalVariant">
    {(field) => (
      <Field>
        <FieldLabel className={fieldLabelClass}>Subset</FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(v) => {
              if (v === "oracle" || v === "s" || v === "m") {
                field.handleChange(v as LongMemEvalVariant);
                if (v === "oracle") {
                  form.setFieldValue("longmemevalMode", "asOf");
                }
              }
            }}
            disabled={disabled}
          >
            <SelectTrigger className={triggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="oracle">oracle (committed)</SelectItem>
              <SelectItem value="s" disabled={!sSubsetAvailable}>
                s{sSubsetAvailable ? "" : " — run eval:longmemeval:vendor s"}
              </SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription>
            A/B needs the vendored <code className="font-mono">s</code> subset.
            Oracle is answer-quality only.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type LongmemevalModeFieldProps = {
  form: EvalRunFormApi;
  disabled: boolean;
  variant: LongMemEvalVariant;
};

export const LongmemevalModeField = ({
  form,
  disabled,
  variant,
}: LongmemevalModeFieldProps) => (
  <form.Field name="longmemevalMode">
    {(field) => (
      <Field>
        <FieldLabel className={fieldLabelClass}>Arms</FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(v) => {
              if (v === "ab" || v === "asOf" || v === "no-asOf") {
                field.handleChange(v as LongmemevalMode);
              }
            }}
            disabled={disabled}
          >
            <SelectTrigger className={triggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ab" disabled={variant === "oracle"}>
                A/B (asOf vs no-asOf)
              </SelectItem>
              <SelectItem value="asOf">asOf only</SelectItem>
              <SelectItem value="no-asOf">no-asOf only</SelectItem>
            </SelectContent>
          </Select>
          {variant === "oracle" && (
            <FieldDescription className="text-destructive">
              Oracle A/B is blind (+0.0pp). Pick one arm, or vendor{" "}
              <code className="font-mono">s</code>.
            </FieldDescription>
          )}
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type ProviderFieldProps = {
  form: EvalRunFormApi;
  name: "embeddingProvider" | "extractionProvider";
  modelName: "embeddingModel" | "extractionModel";
  label: string;
  disabled: boolean;
  warnOpenRouter?: boolean;
};

export const ProviderField = ({
  form,
  name,
  modelName,
  label,
  disabled,
  warnOpenRouter,
}: ProviderFieldProps) => (
  <form.Field name={name}>
    {(field) => (
      <Field>
        <FieldLabel className={fieldLabelClass}>{label}</FieldLabel>
        <FieldContent>
          <Select
            value={field.state.value}
            onValueChange={(v) => {
              if (v === "ollama" || v === "openrouter") {
                field.handleChange(v);
                form.setFieldValue(modelName, undefined);
              }
            }}
            disabled={disabled}
          >
            <SelectTrigger className={triggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ollama">ollama</SelectItem>
              <SelectItem value="openrouter">openrouter</SelectItem>
            </SelectContent>
          </Select>
          {warnOpenRouter && field.state.value === "openrouter" && (
            <FieldDescription className="text-destructive">
              OpenRouter embeddings usually score the vector arm at 0%.
            </FieldDescription>
          )}
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

const DEFAULT_MODEL = "__default__";

type ModelFieldProps = {
  form: EvalRunFormApi;
  name: "embeddingModel" | "extractionModel" | "answerModel" | "judgeModel";
  label: string;
  options: LlmModelDto[];
  disabled: boolean;
  placeholder: string;
  description?: string;
};

export const ModelField = ({
  form,
  name,
  label,
  options,
  disabled,
  placeholder,
  description,
}: ModelFieldProps) => (
  <form.Field name={name}>
    {(field) => {
      const selected = field.state.value ?? DEFAULT_MODEL;
      return (
        <Field>
          <FieldLabel className={fieldLabelClass}>{label}</FieldLabel>
          <FieldContent>
            <Select
              value={selected}
              onValueChange={(v) => {
                if (!v || v === DEFAULT_MODEL) field.handleChange(undefined);
                else field.handleChange(v);
              }}
              disabled={disabled}
            >
              <SelectTrigger className={triggerClass}>
                <SelectValue placeholder={placeholder}>
                  {selected === DEFAULT_MODEL ? placeholder : selected}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT_MODEL}>{placeholder}</SelectItem>
                {options.map((m) => (
                  <SelectItem key={m.modelId} value={m.modelId}>
                    {m.modelId}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {description && <FieldDescription>{description}</FieldDescription>}
          </FieldContent>
        </Field>
      );
    }}
  </form.Field>
);
