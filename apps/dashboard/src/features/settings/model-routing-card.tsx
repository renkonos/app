import {
  EMBEDDING_DIMENSION,
  type InferenceProviderType,
  type Settings,
} from "@renkonos/core";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
} from "@renkonos/ui";
import { Route } from "lucide-react";
import { SettingsCard } from "~/components/settings-card";
import type { LlmModelDto } from "~/server/services";
import { ModelSelect } from "./inference-settings/model-select";
import { modelsFor } from "./inference-settings/provider-models";
import { ProviderSelectField } from "./inference-settings/provider-select-field";
import { SettingsRow } from "./settings-row";
import {
  SETTINGS_CONTROL_CLASS,
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "./settings-styles";
import type { SettingsFormApi } from "./use-settings-form";

type ModelRoutingCardProps = {
  form: SettingsFormApi;
  llmModels: LlmModelDto[];
};

type ModelFieldName =
  | "inference.ollama.embeddingModel"
  | "inference.ollama.completionModel"
  | "inference.openrouter.embeddingModel"
  | "inference.openrouter.completionModel"
  | "inference.openaiCompatible.embeddingModel"
  | "inference.openaiCompatible.completionModel"
  | "inference.claudeCli.completionModel"
  | "inference.extraction.model";

type ModelFieldProps = {
  form: SettingsFormApi;
  name: ModelFieldName;
  label: string;
  models: LlmModelDto[];
  placeholder?: string;
  allowCustom?: boolean;
  description?: React.ReactNode;
};

const RoutingRow = ({
  name,
  blurb,
  children,
}: React.ComponentProps<typeof SettingsRow>) => (
  <SettingsRow name={name} blurb={blurb}>
    <div className="grid content-start gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
      {children}
    </div>
  </SettingsRow>
);

const ModelField = ({
  form,
  name,
  label,
  models,
  placeholder = "Pick from catalog…",
  allowCustom,
  description,
}: ModelFieldProps) => (
  <form.Field name={name}>
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          Model
        </FieldLabel>
        <FieldContent>
          <ModelSelect
            id={field.name}
            label={label}
            value={field.state.value ?? undefined}
            options={models}
            placeholder={placeholder}
            allowCustom={allowCustom}
            onChange={(value) => field.handleChange(value)}
          />
          {description ? (
            <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
              {description}
            </FieldDescription>
          ) : null}
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

type ExtractionConcurrencyFieldProps = {
  form: SettingsFormApi;
};

const ExtractionConcurrencyField = ({
  form,
}: ExtractionConcurrencyFieldProps) => (
  <form.Field name="inference.extraction.concurrency">
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          Concurrency
        </FieldLabel>
        <FieldContent>
          <Input
            id={field.name}
            name={field.name}
            type="number"
            min={1}
            inputMode="numeric"
            value={field.state.value ?? ""}
            placeholder="4"
            onBlur={field.handleBlur}
            onChange={(e) => {
              const value = e.target.value.trim();
              field.handleChange(
                value.length === 0 ? undefined : Number(value),
              );
            }}
            className={SETTINGS_CONTROL_CLASS}
          />
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            Lower this for local models that timeout under parallel load.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

function routingFor(
  llmModels: LlmModelDto[],
  provider: InferenceProviderType,
  usage: "embedding" | "completion",
) {
  const models = modelsFor(llmModels, provider, usage);
  return usage === "embedding" && provider !== "ollama"
    ? models.filter(
        (m) =>
          m.embeddingDim === EMBEDDING_DIMENSION || m.embeddingDim === null,
      )
    : models;
}

type PipelineRowProps = {
  form: SettingsFormApi;
  llmModels: LlmModelDto[];
  inference: Settings["inference"] | undefined;
};

const modelFieldFor = (
  provider: Exclude<InferenceProviderType, "claude-cli">,
  usage: "embeddingModel" | "completionModel",
): ModelFieldName =>
  provider === "ollama"
    ? `inference.ollama.${usage}`
    : provider === "openai-compatible"
      ? `inference.openaiCompatible.${usage}`
      : `inference.openrouter.${usage}`;

/** Claude CLI has no catalog; its model is a free-form alias or id. */
const completionFieldFor = (provider: InferenceProviderType): ModelFieldName =>
  provider === "claude-cli"
    ? "inference.claudeCli.completionModel"
    : modelFieldFor(provider, "completionModel");

const completionProviderFor = (inference: PipelineRowProps["inference"]) =>
  inference?.completionProvider ?? inference?.provider ?? "ollama";

function EmbeddingRow({ form, llmModels, inference }: PipelineRowProps) {
  const provider =
    inference?.embeddingProvider ?? inference?.provider ?? "ollama";
  const models = routingFor(llmModels, provider, "embedding");

  if (provider === "claude-cli") {
    return (
      <RoutingRow
        name="Embedding"
        blurb="Claude CLI cannot embed. Pick an embedding provider."
      >
        <ProviderSelectField
          form={form}
          fieldName="inference.embeddingProvider"
          resolvedProvider={provider}
        />
      </RoutingRow>
    );
  }

  const description =
    provider === "ollama" ? (
      <>
        Schema is fixed at {EMBEDDING_DIMENSION}-dim. Pick a{" "}
        {EMBEDDING_DIMENSION}-dim model.
      </>
    ) : models.length === 0 ? (
      `No ${EMBEDDING_DIMENSION}-dim embedding models found in catalog. Refresh catalog or pin a model.`
    ) : (
      `Only catalog models compatible with ${EMBEDDING_DIMENSION}-dim storage are listed.`
    );

  return (
    <RoutingRow
      name="Embedding"
      blurb="Vector embeddings for semantic search and recall."
    >
      <ProviderSelectField
        form={form}
        fieldName="inference.embeddingProvider"
        resolvedProvider={provider}
      />
      <ModelField
        form={form}
        name={modelFieldFor(provider, "embeddingModel")}
        label="Embedding model"
        models={models}
        allowCustom={provider === "openai-compatible"}
        description={description}
      />
    </RoutingRow>
  );
}

function CompletionRow({ form, llmModels, inference }: PipelineRowProps) {
  const provider = completionProviderFor(inference);
  return (
    <RoutingRow
      name="Completion"
      blurb={
        provider === "claude-cli"
          ? "Claude CLI has no streaming tool calls, so dashboard chat is off with this provider."
          : "Chat and agent turns."
      }
    >
      <ProviderSelectField
        form={form}
        fieldName="inference.completionProvider"
        resolvedProvider={provider}
      />
      <ModelField
        form={form}
        name={completionFieldFor(provider)}
        label="Completion model"
        models={routingFor(llmModels, provider, "completion")}
        allowCustom={
          provider === "openai-compatible" || provider === "claude-cli"
        }
      />
    </RoutingRow>
  );
}

function ExtractionRow({ form, llmModels, inference }: PipelineRowProps) {
  const provider =
    inference?.extraction?.provider ?? completionProviderFor(inference);
  return (
    <RoutingRow
      name="Extraction"
      blurb="Structured entity/relation extraction for ingestion jobs."
    >
      <ProviderSelectField
        form={form}
        fieldName="inference.extraction.provider"
        resolvedProvider={provider}
      />
      <ModelField
        form={form}
        name="inference.extraction.model"
        label="Extraction model"
        models={routingFor(llmModels, provider, "completion")}
        placeholder="Use completion default…"
        allowCustom={provider === "claude-cli"}
      />
      <ExtractionConcurrencyField form={form} />
    </RoutingRow>
  );
}

export const ModelRoutingCard = ({
  form,
  llmModels,
}: ModelRoutingCardProps) => (
  <SettingsCard
    icon={Route}
    title="Model Routing"
    description="Which provider and model each pipeline uses — embedding, completion, and extraction route independently."
  >
    <form.Subscribe selector={(state) => state.values.inference}>
      {(inference) => (
        <div className="divide-y divide-border/50">
          <EmbeddingRow
            form={form}
            llmModels={llmModels}
            inference={inference}
          />
          <CompletionRow
            form={form}
            llmModels={llmModels}
            inference={inference}
          />
          <ExtractionRow
            form={form}
            llmModels={llmModels}
            inference={inference}
          />
        </div>
      )}
    </form.Subscribe>
  </SettingsCard>
);
