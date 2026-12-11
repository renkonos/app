import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@renkonos/ui";
import { ChevronsUpDown } from "lucide-react";
import { useMemo, useState } from "react";
import type { LlmModelDto } from "~/server/services";
import { SETTINGS_CONTROL_INTERACTIVE_CLASS } from "../settings-styles";
import { ModelSelectCommand } from "./model-select-command";

type ModelSelectProps = {
  /** id for the trigger button so a FieldLabel's htmlFor can target it. */
  id?: string;
  label: string;
  value: string | null | undefined;
  options: LlmModelDto[];
  placeholder: string;
  onChange: (value: string | undefined) => void;
  allowCustom?: boolean;
};

export function ModelSelect(props: ModelSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const empty = props.options.length === 0;
  const options = useMemo(
    () =>
      props.options.filter((m) =>
        m.modelId.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [props.options, query],
  );
  const hasExactMatch = useMemo(
    () =>
      props.options.some(
        (m) =>
          m.modelId.toLowerCase() === query.trim().toLowerCase() &&
          query.trim().length > 0,
      ),
    [props.options, query],
  );
  const close = () => setOpen(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={props.id}
            variant="outline"
            size="sm"
            role="combobox"
            aria-label={props.label}
            className={cn(
              "w-full justify-between",
              SETTINGS_CONTROL_INTERACTIVE_CLASS,
            )}
          />
        }
      >
        <span className="truncate">
          {props.value && props.value.length > 0
            ? props.value
            : empty
              ? "No models - refresh catalog"
              : props.placeholder}
        </span>
        <ChevronsUpDown className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-(--anchor-width) p-0" align="start">
        <ModelSelectCommand
          label={props.label}
          value={props.value}
          options={options}
          query={query}
          onQueryChange={setQuery}
          onChange={props.onChange}
          onClose={close}
          allowCustom={props.allowCustom}
          hasExactMatch={hasExactMatch}
        />
      </PopoverContent>
    </Popover>
  );
}
