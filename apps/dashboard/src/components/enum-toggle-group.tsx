import { ToggleGroup, ToggleGroupItem } from "@renkonos/ui";

type EnumToggleGroupProps<T extends string> = {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
  /** Id of the visible label naming the group. */
  "aria-labelledby"?: string;
};

/** Single-select toggle group over a closed string union — narrows on change. */
export const EnumToggleGroup = <T extends string>({
  value,
  options,
  onChange,
  className,
  "aria-labelledby": labelledBy,
}: EnumToggleGroupProps<T>) => (
  <ToggleGroup
    value={[value]}
    onValueChange={(next) => {
      const selected = options.find((option) => option.value === next[0]);
      if (selected) onChange(selected.value);
    }}
    className={className}
    aria-labelledby={labelledBy}
  >
    {options.map((option) => (
      <ToggleGroupItem key={option.value} value={option.value}>
        {option.label}
      </ToggleGroupItem>
    ))}
  </ToggleGroup>
);
