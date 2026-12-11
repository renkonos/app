import type { InferenceProviderType } from "@renkonos/core";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { type LlmModelDto, switchAgentModel } from "~/server/services";

type ActiveModelBadgeProviderSelectProps = {
  completionModels: LlmModelDto[];
  selectedProvider: InferenceProviderType;
  selectedModelId: string;
  onProviderChange: (provider: InferenceProviderType) => void;
  onModelChange: (modelId: string) => void;
  onPendingChange: (pending: boolean) => void;
};

const PROVIDER_OPTIONS: readonly InferenceProviderType[] = [
  "ollama",
  "openrouter",
  "openai-compatible",
];

const isProviderOption = (
  value: string | null,
): value is InferenceProviderType =>
  PROVIDER_OPTIONS.some((provider) => provider === value);

const firstCompletionModel = (
  models: LlmModelDto[],
  provider: InferenceProviderType,
): LlmModelDto | undefined =>
  models
    .filter(
      (m) =>
        m.enabled &&
        m.provider === provider &&
        (m.role === "completion" || m.role === "both"),
    )
    .sort((a, b) => a.modelId.localeCompare(b.modelId))[0];

export function ActiveModelBadgeProviderSelect({
  completionModels,
  selectedProvider,
  selectedModelId,
  onProviderChange,
  onModelChange,
  onPendingChange,
}: ActiveModelBadgeProviderSelectProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const setPendingState = (value: boolean) => {
    setPending(value);
    onPendingChange(value);
  };

  const handleProviderChange = async (nextProvider: string | null) => {
    if (!isProviderOption(nextProvider)) return;
    const first = firstCompletionModel(completionModels, nextProvider);
    if (!first) {
      toast.error(`No completion models available for ${nextProvider}`);
      return;
    }
    const previousProvider = selectedProvider;
    const previousModel = selectedModelId;
    onProviderChange(nextProvider);
    onModelChange(first.modelId);
    setPendingState(true);
    try {
      await switchAgentModel({
        data: { provider: nextProvider, modelId: first.modelId },
      });
      await router.invalidate();
    } catch (e) {
      onProviderChange(previousProvider);
      onModelChange(previousModel);
      toast.error("Failed to switch provider", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setPendingState(false);
    }
  };

  return (
    <Select
      value={selectedProvider}
      disabled={pending}
      onValueChange={handleProviderChange}
    >
      <SelectTrigger
        size="sm"
        className="h-7 w-auto min-w-0 max-w-36 shrink-0 border-transparent bg-transparent px-1.5 py-0 text-[12px] font-normal leading-none text-muted-foreground hover:bg-muted/40 hover:text-foreground"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="min-w-40">
        {PROVIDER_OPTIONS.map((provider) => (
          <SelectItem key={provider} value={provider}>
            {provider}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
