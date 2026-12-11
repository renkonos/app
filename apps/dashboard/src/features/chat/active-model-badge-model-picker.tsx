import type { InferenceProviderType } from "@renkonos/core";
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
} from "@renkonos/ui";
import { useRouter } from "@tanstack/react-router";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type LlmModelDto, switchAgentModel } from "~/server/services";

type ActiveModelBadgeModelPickerProps = {
  selectedProvider: InferenceProviderType;
  selectedModelId: string;
  providerModels: LlmModelDto[];
  onModelChange: (modelId: string) => void;
  pending: boolean;
};

export function ActiveModelBadgeModelPicker({
  selectedProvider,
  selectedModelId,
  providerModels,
  onModelChange,
  pending,
}: ActiveModelBadgeModelPickerProps) {
  const router = useRouter();
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const isDisabled = pending || switching;

  return (
    <>
      <Popover open={modelPickerOpen} onOpenChange={setModelPickerOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              role="combobox"
              className="h-7 min-w-0 max-w-[220px] shrink items-center justify-between gap-1 px-1.5 py-0 text-[12px] font-normal leading-none text-muted-foreground hover:bg-muted/40 hover:text-foreground"
              disabled={isDisabled || providerModels.length === 0}
            />
          }
        >
          <span className="truncate leading-none">
            {selectedModelId || "Select model"}
          </span>
          <ChevronsUpDown className="ml-1 size-3.5 shrink-0 opacity-50" />
        </PopoverTrigger>
        <PopoverContent className="w-[320px] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search models..." />
            <CommandList>
              <CommandEmpty>No models found.</CommandEmpty>
              <CommandGroup heading={selectedProvider}>
                {providerModels.map((m) => (
                  <CommandItem
                    key={m.id}
                    value={m.modelId}
                    disabled={isDisabled}
                    onSelect={async (nextModelId) => {
                      if (!nextModelId || nextModelId === selectedModelId) {
                        setModelPickerOpen(false);
                        return;
                      }
                      const previousModel = selectedModelId;
                      onModelChange(nextModelId);
                      setModelPickerOpen(false);
                      setSwitching(true);
                      try {
                        await switchAgentModel({
                          data: {
                            provider: selectedProvider,
                            modelId: nextModelId,
                          },
                        });
                        await router.invalidate();
                      } catch (e) {
                        onModelChange(previousModel);
                        toast.error("Failed to switch model", {
                          description:
                            e instanceof Error ? e.message : String(e),
                        });
                      } finally {
                        setSwitching(false);
                      }
                    }}
                  >
                    <span className="truncate">{m.modelId}</span>
                    {selectedModelId === m.modelId ? (
                      <Check className="ml-auto size-3" />
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {isDisabled ? (
        <Loader2 className="size-3 animate-spin text-muted-foreground" />
      ) : null}
    </>
  );
}
