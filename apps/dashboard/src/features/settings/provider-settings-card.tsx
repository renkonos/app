import type { InferenceProviderType } from "@renkonos/core";
import { Badge, FieldGroup } from "@renkonos/ui";
import { Plug } from "lucide-react";
import { useState } from "react";
import { SettingsCard } from "~/components/settings-card";
import { useLlmProviderStatusQuery } from "~/lib/llm-provider-status-query";
import type { LlmModelDto, LlmProviderStatusDto } from "~/server/services";
import { CatalogWarningBadge } from "./inference-settings/catalog-warning-badge";
import { OllamaHostField } from "./inference-settings/ollama-host-field";
import { OpenAiCompatibleBaseUrlField } from "./inference-settings/openai-compatible-base-url-field";
import { RefreshCatalogButton } from "./inference-settings/refresh-catalog-button";
import { SecretApiKeyField } from "./inference-settings/secret-api-key-field";
import { SettingsRow } from "./settings-row";
import type { SettingsFormApi } from "./use-settings-form";

type ProviderSettingsCardProps = {
  form: SettingsFormApi;
  llmModels: LlmModelDto[];
  initialProviderStatus?: LlmProviderStatusDto[];
};

type ProviderStatusBadgeProps = {
  status: LlmProviderStatusDto | undefined;
};

type CatalogSummaryProps = {
  models: LlmModelDto[];
};

const CATALOG_PROVIDER_LABELS: [string, string][] = [
  ["ollama", "Ollama"],
  ["openrouter", "OpenRouter"],
  ["openai-compatible", "OpenAI-compatible"],
];

const ClaudeCliNote = () => (
  <p className="text-xs text-muted-foreground">
    No embeddings. In chat, tools that need your approval are withheld. Set the
    binary path in settings.json as{" "}
    <code className="font-mono">inference.claudeCli.binaryPath</code> (defaults
    to <code className="font-mono">claude</code> on PATH).
  </p>
);

const CatalogSummary = ({ models }: CatalogSummaryProps) => {
  if (models.length === 0) {
    return <span>No models discovered yet — refresh the catalog.</span>;
  }
  const parts = CATALOG_PROVIDER_LABELS.flatMap(([provider, label]) => {
    const count = models.filter((m) => m.provider === provider).length;
    return count > 0 ? [`${label} ${count}`] : [];
  });
  return (
    <span className="font-mono text-[11px]">
      {models.length} models · {parts.join(" · ")}
    </span>
  );
};

const ProviderRow = ({
  name,
  blurb,
  children,
}: React.ComponentProps<typeof SettingsRow>) => (
  <SettingsRow name={name} blurb={blurb}>
    <FieldGroup className="gap-4">{children}</FieldGroup>
  </SettingsRow>
);

/** Mirrors the sidecar status chip in `SidecarsCard` — same three states. */
function ProviderStatusBadge({ status }: ProviderStatusBadgeProps) {
  if (!status) return null;
  if (!status.configured) {
    return (
      <Badge variant="outline" className="text-[10px] uppercase font-mono">
        Unconfigured
      </Badge>
    );
  }
  if (status.online) {
    return (
      <Badge
        variant="secondary"
        className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-[10px] uppercase font-mono"
      >
        Online
      </Badge>
    );
  }
  return (
    <Badge
      variant="destructive"
      className="text-[10px] uppercase font-mono opacity-80"
    >
      Unreachable
    </Badge>
  );
}

const findProviderStatus = (
  statuses: LlmProviderStatusDto[],
  id: InferenceProviderType,
): LlmProviderStatusDto | undefined => statuses.find((s) => s.id === id);

type ProviderRowNameProps = {
  label: string;
  status: LlmProviderStatusDto | undefined;
};

const ProviderRowName = ({ label, status }: ProviderRowNameProps) => (
  <>
    {label}
    <ProviderStatusBadge status={status} />
  </>
);

type ClaudeCliRowProps = {
  form: SettingsFormApi;
  status: LlmProviderStatusDto | undefined;
};

function ClaudeCliRow({ form, status }: ClaudeCliRowProps) {
  const [revealApiKey, setRevealApiKey] = useState(false);
  return (
    <ProviderRow
      name={<ProviderRowName label="Claude CLI" status={status} />}
      blurb="Claude Code in headless mode. Uses its own login unless an API key is set."
    >
      <SecretApiKeyField
        form={form}
        name="inference.claudeCli.apiKey"
        description="Optional Anthropic API key. When set, calls use this key and are billed to the API; when empty, the CLI's own login."
        reveal={revealApiKey}
        onToggleReveal={() => setRevealApiKey((v) => !v)}
        emptyAsUndefined
      />
      <ClaudeCliNote />
    </ProviderRow>
  );
}

type ProviderRowsProps = {
  form: SettingsFormApi;
  llmModels: LlmModelDto[];
  providerStatuses: LlmProviderStatusDto[];
};

function ProviderRows({
  form,
  llmModels,
  providerStatuses,
}: ProviderRowsProps) {
  const [revealOpenrouterApiKey, setRevealOpenrouterApiKey] = useState(false);
  const [revealOpenAiCompatibleApiKey, setRevealOpenAiCompatibleApiKey] =
    useState(false);

  return (
    <div className="divide-y divide-border/50">
      <ProviderRow
        name="Catalog"
        blurb="Models discovered from each configured provider."
      >
        <div className="flex min-h-8 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <CatalogWarningBadge models={llmModels} />
          <CatalogSummary models={llmModels} />
        </div>
      </ProviderRow>
      <ProviderRow
        name={
          <ProviderRowName
            label="Ollama"
            status={findProviderStatus(providerStatuses, "ollama")}
          />
        }
        blurb="Local inference host used anywhere Ollama is selected."
      >
        <OllamaHostField form={form} />
      </ProviderRow>
      <ProviderRow
        name={
          <ProviderRowName
            label="OpenRouter"
            status={findProviderStatus(providerStatuses, "openrouter")}
          />
        }
        blurb="Shared API credential used anywhere OpenRouter is selected."
      >
        <SecretApiKeyField
          form={form}
          name="inference.openrouter.apiKey"
          description="Stored in settings for server-side requests."
          reveal={revealOpenrouterApiKey}
          onToggleReveal={() => setRevealOpenrouterApiKey((v) => !v)}
        />
      </ProviderRow>
      <ProviderRow
        name={
          <ProviderRowName
            label="OpenAI-compatible"
            status={findProviderStatus(providerStatuses, "openai-compatible")}
          />
        }
        blurb="vLLM, LM Studio, LocalAI, or hosted compatible APIs."
      >
        <OpenAiCompatibleBaseUrlField form={form} />
        <SecretApiKeyField
          form={form}
          name="inference.openaiCompatible.apiKey"
          description="Optional bearer token for hosted compatible APIs."
          reveal={revealOpenAiCompatibleApiKey}
          onToggleReveal={() => setRevealOpenAiCompatibleApiKey((v) => !v)}
          emptyAsUndefined
        />
      </ProviderRow>
      <ClaudeCliRow
        form={form}
        status={findProviderStatus(providerStatuses, "claude-cli")}
      />
    </div>
  );
}

export function ProviderSettingsCard({
  form,
  llmModels,
  initialProviderStatus,
}: ProviderSettingsCardProps) {
  const providerStatuses =
    useLlmProviderStatusQuery({ initialData: initialProviderStatus }).data ??
    [];

  return (
    <SettingsCard
      icon={Plug}
      title="Providers"
      description="Endpoints and credentials. Model routing below picks between these per pipeline."
      action={<RefreshCatalogButton />}
    >
      <ProviderRows
        form={form}
        llmModels={llmModels}
        providerStatuses={providerStatuses}
      />
    </SettingsCard>
  );
}
