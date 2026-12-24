import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
} from "@renkonos/ui";
import { useRouter } from "@tanstack/react-router";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  type AgentModelInfoDto,
  type LlmModelDto,
  switchAgentModel,
} from "~/server/services";

type ModelPickerProps = {
  modelInfo: AgentModelInfoDto;
  completionModels: readonly LlmModelDto[];
};

type ModelChoice = Pick<LlmModelDto, "provider" | "modelId">;

const isUsable = ({ enabled, role }: LlmModelDto): boolean =>
  enabled && (role === "completion" || role === "both");

type ProviderModels = readonly [provider: string, models: LlmModelDto[]];

/** Usable models by provider, both in name order. */
const byProvider = (models: readonly LlmModelDto[]): ProviderModels[] => {
  const usable = models.filter(isUsable);
  return [...new Set(usable.map(({ provider }) => provider))]
    .sort()
    .map((name) => [
      name,
      usable
        .filter(({ provider }) => provider === name)
        .sort((a, b) => a.modelId.localeCompare(b.modelId)),
    ]);
};

type ModelOptionProps = {
  model: LlmModelDto;
  isActive: boolean;
  onPick: () => void;
};

const ModelOption = ({ model, isActive, onPick }: ModelOptionProps) => (
  <CommandItem
    value={`${model.provider}/${model.modelId}`}
    data-checked={isActive}
    onSelect={onPick}
  >
    <span className="truncate">{model.modelId}</span>
  </CommandItem>
);

const isSameModel = (a: ModelChoice, b: ModelChoice): boolean =>
  a.modelId === b.modelId && a.provider === b.provider;

/**
 * The model that answers next, as one quiet control. A model belongs to a
 * provider, so the provider is a heading in the list and not a second choice.
 */
export function ModelPicker({ modelInfo, completionModels }: ModelPickerProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [switching, startSwitch] = useTransition();
  const [active, setActive] = useOptimistic<ModelChoice>(modelInfo);
  const groups = byProvider(completionModels);
  const unreliable = modelInfo.knownBadToolCalling && !switching;

  const pick = ({ provider, modelId }: ModelChoice) => {
    setOpen(false);
    if (isSameModel({ provider, modelId }, active)) return;
    startSwitch(async () => {
      setActive({ provider, modelId });
      try {
        await switchAgentModel({ data: { provider, modelId } });
        await router.invalidate();
      } catch (e) {
        toast.error("Failed to switch model", {
          description: e instanceof Error ? e.message : String(e),
        });
      }
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Model: ${active.modelId}`}
            title={
              unreliable
                ? `${active.modelId} is unreliable at calling tools. Another model will answer better.`
                : `${active.modelId} (${active.provider})`
            }
            disabled={switching || groups.length === 0}
            className="h-8 min-w-0 shrink gap-1.5 px-2 text-[13px] font-normal text-muted-foreground"
          />
        }
      >
        {switching && <Spinner aria-hidden className="size-3.5" />}
        {unreliable && (
          <TriangleAlert aria-hidden className="size-3.5 text-status-active" />
        )}
        <span className="truncate">{active.modelId || "Select a model"}</span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-0" align="end">
        <Command>
          <CommandInput placeholder="Search models" />
          <CommandList>
            <CommandEmpty>No models found.</CommandEmpty>
            {groups.map(([provider, models]) => (
              <CommandGroup key={provider} heading={provider}>
                {models.map((model) => (
                  <ModelOption
                    key={model.id}
                    model={model}
                    isActive={isSameModel(model, active)}
                    onPick={() => pick(model)}
                  />
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
