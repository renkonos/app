import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import type { ReactNode } from "react";

/**
 * Select can't represent "no value" with an empty-string item, so the
 * inherit choice is encoded with a sentinel and mapped back to `""` for
 * callers. `items` maps values to labels so the trigger never shows the
 * sentinel itself.
 */
const INHERIT = "__inherit__";

export type InheritSelectOption = {
  value: string;
  label: ReactNode;
};

type InheritSelectProps = {
  id: string;
  /** Current value; an empty string means "inherit". */
  value: string;
  /** Receives the selected value, or an empty string when inherit is chosen. */
  onChange: (value: string) => void;
  inheritLabel: ReactNode;
  options: readonly InheritSelectOption[];
  disabled?: boolean;
};

export const InheritSelect = ({
  id,
  value,
  onChange,
  inheritLabel,
  options,
  disabled,
}: InheritSelectProps) => (
  <Select
    items={[{ value: INHERIT, label: inheritLabel }, ...options]}
    value={value.length === 0 ? INHERIT : value}
    onValueChange={(v) => {
      const next = v ?? INHERIT;
      onChange(next === INHERIT ? "" : next);
    }}
    disabled={disabled}
  >
    <SelectTrigger id={id} className="w-full">
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      <SelectItem value={INHERIT}>{inheritLabel}</SelectItem>
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);
