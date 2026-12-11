import { cn } from "@renkonos/ui";
import { useEffect, useMemo, useState } from "react";
import type { AgentModelInfoDto, LlmModelDto } from "~/server/services";
import { ActiveModelBadgeSwitcher } from "./active-model-badge-switcher";

type ActiveModelBadgeProps = {
  modelInfo: AgentModelInfoDto;
  completionModels?: LlmModelDto[];
};

/** Model chrome for the composer toolbar (sits beside the Agent badge). */
export function ActiveModelBadge({
  modelInfo,
  completionModels,
}: ActiveModelBadgeProps) {
  const [selectedProvider, setSelectedProvider] = useState(modelInfo.provider);
  const [selectedModelId, setSelectedModelId] = useState(modelInfo.modelId);

  useEffect(() => {
    setSelectedProvider(modelInfo.provider);
    setSelectedModelId(modelInfo.modelId);
  }, [modelInfo.modelId, modelInfo.provider]);

  const providerModels = useMemo(
    () =>
      !completionModels
        ? []
        : completionModels
            .filter(
              (m) =>
                m.enabled && (m.role === "completion" || m.role === "both"),
            )
            .filter((m) => m.provider === selectedProvider)
            .sort((a, b) => a.modelId.localeCompare(b.modelId)),
    [completionModels, selectedProvider],
  );

  const { knownBadToolCalling } = modelInfo;
  const canSwitch = (completionModels?.length ?? 0) > 0;

  return (
    <div
      title={
        knownBadToolCalling
          ? `${selectedModelId} is known to be unreliable at tool-calling. Consider switching to another model.`
          : `Active agent model: ${selectedModelId} (${selectedProvider})`
      }
      className={cn(
        "flex min-w-0 items-center gap-1.5 self-center text-[12px] text-muted-foreground",
        knownBadToolCalling && "text-destructive",
      )}
    >
      {canSwitch && completionModels ? (
        <ActiveModelBadgeSwitcher
          completionModels={completionModels}
          selectedProvider={selectedProvider}
          selectedModelId={selectedModelId}
          providerModels={providerModels}
          onProviderChange={setSelectedProvider}
          onModelChange={setSelectedModelId}
        />
      ) : (
        <span className="truncate text-foreground/80">{selectedModelId}</span>
      )}
    </div>
  );
}
