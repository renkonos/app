import { Button, Input } from "@renkonos/ui";
import type { ReactNode } from "react";

export type IconSuggestOption = {
  /** Value applied when the option is picked; also the datalist value. */
  value: string;
  /** Display text for the native datalist entry. */
  datalistLabel: string;
  /** Lowercased terms matched against the typed query. */
  searchTerms: readonly string[];
  /** Button content in the suggestion grid. */
  content: ReactNode;
};

type IconSuggestPickerProps = {
  id: string;
  listId: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly IconSuggestOption[];
  placeholder: string;
  maxLength: number;
  inputClassName: string;
  gridClassName: string;
  buttonClassName: string;
  /** Normalizes the raw input before comparing against option values. */
  normalize: (raw: string) => string;
};

/**
 * Free-text icon input backed by a native datalist plus a clickable
 * suggestion grid. Typing filters the grid; an exact (normalized) match
 * highlights the corresponding button.
 */
export function IconSuggestPicker({
  id,
  listId,
  value,
  onValueChange,
  options,
  placeholder,
  maxLength,
  inputClassName,
  gridClassName,
  buttonClassName,
  normalize,
}: IconSuggestPickerProps) {
  const query = value.trim().toLowerCase();
  const suggestions = query.length
    ? options.filter((option) =>
        option.searchTerms.some((term) => term.includes(query)),
      )
    : options;

  return (
    <div className="grid gap-2">
      <Input
        id={id}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        list={listId}
        placeholder={placeholder}
        maxLength={maxLength}
        className={inputClassName}
      />
      <datalist id={listId}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.datalistLabel}
          </option>
        ))}
      </datalist>
      <div className={gridClassName}>
        {suggestions.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant={normalize(value) === option.value ? "default" : "outline"}
            size="sm"
            className={buttonClassName}
            onClick={() => onValueChange(option.value)}
          >
            {option.content}
          </Button>
        ))}
      </div>
    </div>
  );
}
