import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@renkonos/ui";
import { Check } from "lucide-react";
import type { LlmModelDto } from "~/server/services";

const INHERIT_VALUE = "__inherit__";

type ModelSelectCommandProps = {
  label: string;
  value: string | null | undefined;
  options: LlmModelDto[];
  query: string;
  onQueryChange: (query: string) => void;
  onChange: (value: string | undefined) => void;
  onClose: () => void;
  allowCustom?: boolean;
  hasExactMatch: boolean;
};

export const ModelSelectCommand = ({
  label,
  value,
  options,
  query,
  onQueryChange,
  onChange,
  onClose,
  allowCustom,
  hasExactMatch,
}: ModelSelectCommandProps) => (
  <Command>
    <CommandInput
      aria-label={`${label} search`}
      value={query}
      onValueChange={onQueryChange}
      placeholder="Search models…"
    />
    <CommandList>
      <CommandEmpty>No models found.</CommandEmpty>
      <CommandGroup heading="Selection">
        <CommandItem
          value={INHERIT_VALUE}
          onSelect={() => {
            onChange(undefined);
            onClose();
            onQueryChange("");
          }}
        >
          Use catalog default
          {(!value || value.length === 0) && (
            <Check className="ml-auto size-3" />
          )}
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Models">
        {options.map((m) => (
          <CommandItem
            key={m.id}
            value={m.modelId}
            onSelect={() => {
              onChange(m.modelId);
              onClose();
              onQueryChange("");
            }}
          >
            <span className="truncate font-mono">{m.modelId}</span>
            {!m.toolCalling ? (
              <span className="ml-2 text-amber-500">⚠</span>
            ) : null}
            {value === m.modelId && <Check className="ml-auto size-3" />}
          </CommandItem>
        ))}
        {allowCustom && query.trim().length > 0 && !hasExactMatch && (
          <CommandItem
            value={`custom:${query.trim()}`}
            onSelect={() => {
              onChange(query.trim());
              onClose();
              onQueryChange("");
            }}
          >
            <span className="truncate font-mono">
              Use custom model id: {query.trim()}
            </span>
          </CommandItem>
        )}
      </CommandGroup>
    </CommandList>
  </Command>
);
