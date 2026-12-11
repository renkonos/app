import type { LongMemEvalVariant, RecordedEvalSuite } from "@renkonos/core";
import {
  FieldGroup,
  FieldLegend,
  FieldSet,
  META_LABEL_CLASSES,
} from "@renkonos/ui";
import { useStore } from "@tanstack/react-form";
import type { LlmModelDto } from "~/server/services";
import { evalModelsFor } from "./eval-model-options";
import {
  ConcurrencyField,
  LongmemevalModeField,
  LongmemevalVariantField,
  ModelField,
  ProviderField,
  SuiteField,
  TargetEnvField,
} from "./eval-run-fields";
import type { EvalRunFormApi } from "./use-eval-run-form";

type EvalRunConfigGridProps = {
  form: EvalRunFormApi;
  llmModels: LlmModelDto[];
  disabled: boolean;
  suiteOptions: { value: RecordedEvalSuite; label: string }[];
  longmemevalSAvailable: boolean;
};

type LongmemevalFieldsProps = {
  form: EvalRunFormApi;
  disabled: boolean;
  sSubsetAvailable: boolean;
  variant: LongMemEvalVariant;
};

const LongmemevalFields = ({
  form,
  disabled,
  sSubsetAvailable,
  variant,
}: LongmemevalFieldsProps) => (
  <FieldSet>
    <FieldLegend className={META_LABEL_CLASSES} variant="label">
      LongMemEval
    </FieldLegend>
    <div className="grid gap-4 sm:grid-cols-2">
      <LongmemevalVariantField
        form={form}
        disabled={disabled}
        sSubsetAvailable={sSubsetAvailable}
      />
      <LongmemevalModeField form={form} disabled={disabled} variant={variant} />
    </div>
  </FieldSet>
);

type ModelFieldsProps = {
  form: EvalRunFormApi;
  llmModels: LlmModelDto[];
  disabled: boolean;
  embeddingProvider: "ollama" | "openrouter";
  extractionProvider: "ollama" | "openrouter";
};

const ModelFields = ({
  form,
  llmModels,
  disabled,
  embeddingProvider,
  extractionProvider,
}: ModelFieldsProps) => {
  const embeddingOptions = evalModelsFor(
    llmModels,
    embeddingProvider,
    "embedding",
  );
  const extractionOptions = evalModelsFor(
    llmModels,
    extractionProvider,
    "completion",
  );

  const defaultEmbedding = embeddingOptions[0]?.modelId;
  const defaultExtraction = extractionOptions[0]?.modelId;

  const embeddingPlaceholder = defaultEmbedding
    ? `Corpus default (${defaultEmbedding})`
    : "Corpus default";

  const extractionPlaceholder = defaultExtraction
    ? `Provider default (${defaultExtraction})`
    : "Provider default";

  return (
    <FieldSet>
      <FieldLegend className={META_LABEL_CLASSES} variant="label">
        Models
      </FieldLegend>
      <div className="grid gap-6 sm:grid-cols-2">
        <FieldGroup className="gap-4 rounded-lg border border-border/50 bg-muted/20 p-4">
          <p className="font-mono text-[11px] font-medium text-muted-foreground">
            Embedding
          </p>
          <ProviderField
            form={form}
            name="embeddingProvider"
            modelName="embeddingModel"
            label="Provider"
            disabled={disabled}
            warnOpenRouter
          />
          <ModelField
            form={form}
            name="embeddingModel"
            label="Model"
            options={embeddingOptions}
            disabled={disabled}
            placeholder={embeddingPlaceholder}
          />
        </FieldGroup>
        <FieldGroup className="gap-4 rounded-lg border border-border/50 bg-muted/20 p-4">
          <p className="font-mono text-[11px] font-medium text-muted-foreground">
            Extraction
          </p>
          <ProviderField
            form={form}
            name="extractionProvider"
            modelName="extractionModel"
            label="Provider"
            disabled={disabled}
          />
          <ModelField
            form={form}
            name="extractionModel"
            label="Model"
            options={extractionOptions}
            disabled={disabled}
            placeholder={extractionPlaceholder}
          />
        </FieldGroup>
      </div>
    </FieldSet>
  );
};

type AnswerModelFieldsProps = {
  form: EvalRunFormApi;
  llmModels: LlmModelDto[];
  disabled: boolean;
};

/**
 * Answer/judge model for `hotpot-answers` and `longmemeval`. No provider
 * toggle here (unlike Embedding/Extraction): `resolveAnswerModel` /
 * `resolveJudgeModel` (packages/e2e/eval/hotpot/answer-eval.ts) just take a
 * model tag — the provider is whatever `settings.inference` already routes
 * completions through, there's no per-run override for it.
 */
const AnswerModelFields = ({
  form,
  llmModels,
  disabled,
}: AnswerModelFieldsProps) => {
  const completionOptions = evalModelsFor(llmModels, undefined, "completion");

  return (
    <FieldSet>
      <FieldLegend className={META_LABEL_CLASSES} variant="label">
        Answer quality
      </FieldLegend>
      <div className="grid gap-4 sm:grid-cols-2">
        <ModelField
          form={form}
          name="answerModel"
          label="Answer model"
          options={completionOptions}
          disabled={disabled}
          placeholder="Settings default"
        />
        <ModelField
          form={form}
          name="judgeModel"
          label="Judge model"
          options={completionOptions}
          disabled={disabled}
          placeholder="Settings default"
          description="Left blank, a judge equal to the answer model is skipped to avoid self-grading."
        />
      </div>
    </FieldSet>
  );
};

export function EvalRunConfigGrid({
  form,
  llmModels,
  disabled,
  suiteOptions,
  longmemevalSAvailable,
}: EvalRunConfigGridProps) {
  const embeddingProvider = useStore(
    form.store,
    (s) => s.values.embeddingProvider,
  );
  const extractionProvider = useStore(
    form.store,
    (s) => s.values.extractionProvider,
  );
  const suite = useStore(form.store, (s) => s.values.suite);
  const longmemevalVariant = useStore(
    form.store,
    (s) => s.values.longmemevalVariant,
  );

  return (
    <FieldGroup className="gap-6">
      <FieldSet>
        <FieldLegend className={META_LABEL_CLASSES} variant="label">
          Run
        </FieldLegend>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SuiteField form={form} disabled={disabled} options={suiteOptions} />
          <TargetEnvField form={form} disabled={disabled} />
          <ConcurrencyField form={form} disabled={disabled} />
        </div>
      </FieldSet>

      {suite === "longmemeval" && (
        <LongmemevalFields
          form={form}
          disabled={disabled}
          sSubsetAvailable={longmemevalSAvailable}
          variant={longmemevalVariant}
        />
      )}

      {(suite === "hotpot-answers" || suite === "longmemeval") && (
        <AnswerModelFields
          form={form}
          llmModels={llmModels}
          disabled={disabled}
        />
      )}

      <ModelFields
        form={form}
        llmModels={llmModels}
        disabled={disabled}
        embeddingProvider={embeddingProvider}
        extractionProvider={extractionProvider}
      />
    </FieldGroup>
  );
}
