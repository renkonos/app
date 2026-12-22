import { useField } from "@re-reduced/form/react";
import type { LlmProvider } from "@renkonos/core";
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@renkonos/ui";
import { Check, ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { filterEmbeddingModelsForProvider } from "~/lib/embedding-models";
import type { LlmModelDto } from "~/server/services";
import type { IngestionFormStore } from "./ingestion-form-container";

type IngestionEmbeddingModelFieldProps = {
  form: IngestionFormStore;
  embeddingPlaceholder: string;
  embeddingModelOptions: LlmModelDto[];
  defaultEmbeddingProvider: LlmProvider;
  provider: LlmProvider | undefined;
};

export function IngestionEmbeddingModelField({
  form,
  embeddingPlaceholder,
  embeddingModelOptions,
  defaultEmbeddingProvider,
  provider,
}: IngestionEmbeddingModelFieldProps) {
  const field = useField(form, "embeddingModel");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const resolvedProvider = provider ?? defaultEmbeddingProvider;
  const providerModelOptions = filterEmbeddingModelsForProvider(
    embeddingModelOptions,
    resolvedProvider,
  );
  const filteredModelOptions = providerModelOptions.filter((m) =>
    m.modelId.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <Field>
      <FieldLabel
        htmlFor={field.name}
        className="font-mono text-[11px] uppercase tracking-widest"
      >
        Embedding Model
      </FieldLabel>
      <FieldContent>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                role="combobox"
                className="w-full justify-between border-border/70 bg-card/85 font-mono"
              />
            }
          >
            <span className="truncate text-left">
              {field.value ?? embeddingPlaceholder}
            </span>
            <ChevronsUpDown className="ml-2 size-3.5 shrink-0 opacity-50" />
          </PopoverTrigger>
          <PopoverContent className="w-(--anchor-width) p-0" align="start">
            <Command>
              <CommandInput
                value={query}
                onValueChange={setQuery}
                placeholder="Search embedding models..."
              />
              <CommandList>
                <CommandEmpty>No models found.</CommandEmpty>
                <CommandGroup heading="Selection">
                  <CommandItem
                    value="__inherit__"
                    onSelect={() => {
                      field.onChange(undefined);
                      setOpen(false);
                      setQuery("");
                    }}
                  >
                    Use workspace default
                    {!field.value && <Check className="ml-auto size-3" />}
                  </CommandItem>
                </CommandGroup>
                <CommandGroup heading={`Catalog (${resolvedProvider})`}>
                  {filteredModelOptions.map((m) => (
                    <CommandItem
                      key={m.id}
                      value={m.modelId}
                      onSelect={() => {
                        field.onChange(m.modelId);
                        setOpen(false);
                        setQuery("");
                      }}
                    >
                      <span className="truncate font-mono">{m.modelId}</span>
                      {field.value === m.modelId && (
                        <Check className="ml-auto size-3" />
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        <FieldDescription className="text-xs italic">
          Override provider/model for this ingest only. Leave blank to use the
          workspace default.
        </FieldDescription>
      </FieldContent>
    </Field>
  );
}
