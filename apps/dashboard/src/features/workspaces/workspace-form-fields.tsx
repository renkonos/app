import { type LlmProvider, LlmProviderSchema } from "@renkonos/core";
import {
  Button,
  DASHBOARD_THEME_IDS,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
  Textarea,
} from "@renkonos/ui";
import type { ReactNode } from "react";
import { filterEmbeddingModelsForProvider } from "~/lib/embedding-models";
import type { LlmModelDto } from "~/server/services";
import {
  WORKSPACE_EMOJI_OPTIONS,
  WORKSPACE_LUCIDE_OPTIONS,
  type WorkspaceLucideOption,
} from "./icon-options";
import {
  type IconSuggestOption,
  IconSuggestPicker,
} from "./icon-suggest-picker";
import { InheritSelect, type InheritSelectOption } from "./inherit-select";
import type { WorkspaceFormApi } from "./use-workspace-form";
import { WorkspaceIconFrame } from "./workspace-avatar";

type WorkspaceFormFieldsProps = {
  form: WorkspaceFormApi;
  idPrefix: string;
  llmModels: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
};

export const WorkspaceFormFields = ({
  form,
  idPrefix,
  llmModels,
  defaultEmbeddingProvider,
}: WorkspaceFormFieldsProps) => (
  <div className="grid gap-4">
    <form.Field name="name">
      {(field) => (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-name`}>Name</FieldLabel>
          <FieldContent>
            <Input
              id={`${idPrefix}-name`}
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
              autoFocus
              maxLength={120}
            />
          </FieldContent>
        </Field>
      )}
    </form.Field>

    <form.Field name="description">
      {(field) => (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-description`}>
            Description
          </FieldLabel>
          <FieldContent>
            <Textarea
              id={`${idPrefix}-description`}
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
              maxLength={500}
              placeholder="What lives in this workspace?"
            />
          </FieldContent>
          <FieldDescription>Optional. Up to 500 characters.</FieldDescription>
        </Field>
      )}
    </form.Field>

    <IconFields form={form} idPrefix={idPrefix} />

    <form.Field name="themeId">
      {(field) => (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-theme`}>Theme</FieldLabel>
          <FieldContent>
            <InheritSelect
              id={`${idPrefix}-theme`}
              value={field.state.value}
              onChange={field.handleChange}
              inheritLabel="Inherit global theme"
              options={DASHBOARD_THEME_IDS.map((id) => ({
                value: id,
                label: id,
              }))}
            />
          </FieldContent>
        </Field>
      )}
    </form.Field>

    <form.Field name="timezone">
      {(field) => (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-timezone`}>Timezone</FieldLabel>
          <FieldContent>
            <InheritSelect
              id={`${idPrefix}-timezone`}
              value={field.state.value}
              onChange={field.handleChange}
              inheritLabel="UTC (default)"
              options={TIMEZONE_OPTIONS}
            />
          </FieldContent>
          <FieldDescription>
            Frame for day, week, and month counts, and for the dates the agent
            reads as "yesterday" or "last week".
          </FieldDescription>
        </Field>
      )}
    </form.Field>

    <EmbeddingFields
      form={form}
      idPrefix={idPrefix}
      llmModels={llmModels}
      defaultEmbeddingProvider={defaultEmbeddingProvider}
    />
  </div>
);

/**
 * Every zone the runtime knows, which is the same tz database Postgres
 * validates the write against. Listing them beats a curated shortlist that
 * would leave someone unable to pick their own city.
 */
const TIMEZONE_OPTIONS: readonly InheritSelectOption[] = Intl.supportedValuesOf(
  "timeZone",
).map((zone) => ({ value: zone, label: zone }));

type IconFieldsProps = {
  form: WorkspaceFormApi;
  idPrefix: string;
};

type IconType = "none" | "emoji" | "lucide";

const resolveLucideOption = (
  rawValue: string,
): WorkspaceLucideOption | undefined => {
  const normalized = rawValue.trim().toLowerCase();
  return WORKSPACE_LUCIDE_OPTIONS.find((option) => option.name === normalized);
};

function IconFields({ form, idPrefix }: IconFieldsProps) {
  return (
    <form.Field name="iconType">
      {(typeField) => (
        <form.Field name="iconValue">
          {(valueField) => (
            <Field>
              <FieldLabel>Icon</FieldLabel>
              <FieldContent>
                <IconPickerPanel
                  idPrefix={idPrefix}
                  type={typeField.state.value}
                  value={valueField.state.value}
                  onTypeChange={(type) => {
                    typeField.handleChange(type);
                    if (type === "none") valueField.handleChange("");
                  }}
                  onValueChange={valueField.handleChange}
                  onClear={() => {
                    typeField.handleChange("none");
                    valueField.handleChange("");
                  }}
                />
              </FieldContent>
              <FieldDescription>
                Choose none, an emoji, or a Lucide icon. Custom Lucide names are
                still supported.
              </FieldDescription>
            </Field>
          )}
        </form.Field>
      )}
    </form.Field>
  );
}

type IconPickerPanelProps = {
  idPrefix: string;
  type: IconType;
  value: string;
  onTypeChange: (type: IconType) => void;
  onValueChange: (value: string) => void;
  onClear: () => void;
};

type IconTypeSelectorProps = {
  active: IconType;
  onChange: (type: IconType) => void;
};

const EMOJI_SUGGESTIONS: readonly IconSuggestOption[] =
  WORKSPACE_EMOJI_OPTIONS.map((option) => ({
    value: option.emoji,
    datalistLabel: `${option.emoji} ${option.label}`,
    searchTerms: [option.emoji, option.label.toLowerCase(), ...option.keywords],
    content: option.emoji,
  }));

const LUCIDE_SUGGESTIONS: readonly IconSuggestOption[] =
  WORKSPACE_LUCIDE_OPTIONS.map(({ name, label, Icon }) => ({
    value: name,
    datalistLabel: `${name} — ${label}`,
    searchTerms: [name, label.toLowerCase()],
    content: (
      <>
        <Icon className="size-3.5" />
        <span className="truncate text-xs">{label}</span>
      </>
    ),
  }));

function IconPickerPanel({
  idPrefix,
  type,
  value,
  onTypeChange,
  onValueChange,
  onClear,
}: IconPickerPanelProps) {
  return (
    <div className="grid gap-3 rounded-lg border border-border/60 bg-card/30 p-3">
      <IconTypeSelector active={type} onChange={onTypeChange} />
      {type === "emoji" ? (
        <IconSuggestPicker
          id={`${idPrefix}-icon-value`}
          listId={`${idPrefix}-emoji-autocomplete`}
          value={value}
          onValueChange={onValueChange}
          options={EMOJI_SUGGESTIONS}
          placeholder="Pick from below or paste any emoji"
          maxLength={8}
          inputClassName="text-base"
          gridClassName="grid grid-cols-5 gap-1.5"
          buttonClassName="h-9 text-base"
          normalize={(raw) => raw.trim()}
        />
      ) : null}
      {type === "lucide" ? (
        <IconSuggestPicker
          id={`${idPrefix}-icon-value`}
          listId={`${idPrefix}-lucide-autocomplete`}
          value={value}
          onValueChange={onValueChange}
          options={LUCIDE_SUGGESTIONS}
          placeholder="e.g. book-open"
          maxLength={64}
          inputClassName="font-mono text-sm"
          gridClassName="grid grid-cols-2 gap-1.5"
          buttonClassName="justify-start gap-2 font-normal"
          normalize={(raw) => raw.trim().toLowerCase()}
        />
      ) : null}
      <IconPreview type={type} value={value}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={type === "none" && value.length === 0}
          onClick={onClear}
        >
          Clear
        </Button>
      </IconPreview>
    </div>
  );
}

function IconTypeSelector({ active, onChange }: IconTypeSelectorProps) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {(["none", "emoji", "lucide"] as const).map((type) => (
        <Button
          key={type}
          type="button"
          variant={active === type ? "default" : "outline"}
          size="sm"
          className="capitalize"
          onClick={() => onChange(type)}
        >
          {type === "none" ? "None" : type === "emoji" ? "Emoji" : "Lucide"}
        </Button>
      ))}
    </div>
  );
}

type IconPreviewProps = {
  type: IconType;
  value: string;
  children?: ReactNode;
};

function IconPreview({ type, value, children }: IconPreviewProps) {
  const trimmed = value.trim();
  const selectedLucide = resolveLucideOption(trimmed);

  const content =
    type === "emoji" && trimmed.length > 0 ? (
      <span className="text-2xl leading-none">{trimmed}</span>
    ) : type === "lucide" && trimmed.length > 0 ? (
      selectedLucide ? (
        <selectedLucide.Icon className="size-5 text-foreground" />
      ) : (
        <span className="font-mono text-xs text-muted-foreground">
          {trimmed.slice(0, 12)}
        </span>
      )
    ) : (
      <span className="text-xs text-muted-foreground">No icon</span>
    );

  return (
    <div className="flex items-center justify-between rounded-md border border-dashed border-border/70 bg-muted/20 px-3 py-2">
      <div className="flex items-center gap-2">
        <WorkspaceIconFrame className="size-10 border border-border/60 bg-card/80">
          {content}
        </WorkspaceIconFrame>
        <div className="grid">
          <span className="text-xs font-medium text-foreground">Preview</span>
          <span className="font-mono text-[11px] text-muted-foreground">
            {type === "none" ? "none" : trimmed.length > 0 ? trimmed : "empty"}
          </span>
        </div>
      </div>
      {children}
    </div>
  );
}

type EmbeddingFieldsProps = {
  form: WorkspaceFormApi;
  idPrefix: string;
  llmModels: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
};

function EmbeddingFields({
  form,
  idPrefix,
  llmModels,
  defaultEmbeddingProvider,
}: EmbeddingFieldsProps) {
  return (
    <form.Field name="embeddingProvider">
      {(providerField) => {
        const resolvedProvider =
          providerField.state.value ?? defaultEmbeddingProvider;
        const modelOptions = filterEmbeddingModelsForProvider(
          llmModels,
          resolvedProvider,
        );
        return (
          <div className="grid gap-4">
            <Field>
              <FieldLabel htmlFor={`${idPrefix}-embedding-provider`}>
                Embedding provider
              </FieldLabel>
              <FieldContent>
                <InheritSelect
                  id={`${idPrefix}-embedding-provider`}
                  value={providerField.state.value ?? ""}
                  onChange={(raw) => {
                    const parsed = LlmProviderSchema.safeParse(raw);
                    const next = parsed.success ? parsed.data : undefined;
                    providerField.handleChange(next);
                    const nextOptions = filterEmbeddingModelsForProvider(
                      llmModels,
                      next ?? defaultEmbeddingProvider,
                    );
                    const currentModel = form.getFieldValue("embeddingModel");
                    if (
                      currentModel &&
                      !nextOptions.some((m) => m.modelId === currentModel)
                    ) {
                      form.setFieldValue("embeddingModel", "");
                    }
                  }}
                  inheritLabel={`Inherit global default (${defaultEmbeddingProvider})`}
                  options={LlmProviderSchema.options.map((provider) => ({
                    value: provider,
                    label: provider,
                  }))}
                />
              </FieldContent>
            </Field>

            <form.Field name="embeddingModel">
              {(modelField) => (
                <Field>
                  <FieldLabel htmlFor={`${idPrefix}-embedding-model`}>
                    Embedding model
                  </FieldLabel>
                  <FieldContent>
                    <InheritSelect
                      id={`${idPrefix}-embedding-model`}
                      value={modelField.state.value}
                      onChange={modelField.handleChange}
                      inheritLabel="Inherit provider default"
                      options={modelOptions.map((m) => ({
                        value: m.modelId,
                        label: m.modelId,
                      }))}
                      disabled={modelOptions.length === 0}
                    />
                  </FieldContent>
                  {modelOptions.length === 0 ? (
                    <FieldDescription>
                      No embedding models registered for{" "}
                      <span className="font-mono">{resolvedProvider}</span>.
                    </FieldDescription>
                  ) : null}
                </Field>
              )}
            </form.Field>
          </div>
        );
      }}
    </form.Field>
  );
}
