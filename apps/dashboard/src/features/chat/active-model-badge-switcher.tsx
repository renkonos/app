import type { InferenceProviderType } from "@renkonos/core";
import { useState } from "react";
import type { LlmModelDto } from "~/server/services";
import { ActiveModelBadgeModelPicker } from "./active-model-badge-model-picker";
import { ActiveModelBadgeProviderSelect } from "./active-model-badge-provider-select";

type ActiveModelBadgeSwitcherProps = {
  completionModels: LlmModelDto[];
  selectedProvider: InferenceProviderType;
  selectedModelId: string;
  providerModels: LlmModelDto[];
  onProviderChange: (provider: InferenceProviderType) => void;
  onModelChange: (modelId: string) => void;
};

export function ActiveModelBadgeSwitcher({
  completionModels,
  selectedProvider,
  selectedModelId,
  providerModels,
  onProviderChange,
  onModelChange,
}: ActiveModelBadgeSwitcherProps) {
  const [providerPending, setProviderPending] = useState(false);

  return (
    <>
      <ActiveModelBadgeProviderSelect
        completionModels={completionModels}
        selectedProvider={selectedProvider}
        selectedModelId={selectedModelId}
        onProviderChange={onProviderChange}
        onModelChange={onModelChange}
        onPendingChange={setProviderPending}
      />
      <ActiveModelBadgeModelPicker
        selectedProvider={selectedProvider}
        selectedModelId={selectedModelId}
        providerModels={providerModels}
        onModelChange={onModelChange}
        pending={providerPending}
      />
    </>
  );
}
