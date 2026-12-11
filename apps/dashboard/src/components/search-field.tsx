import {
  cn,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@renkonos/ui";
import { Loader2, Search, X } from "lucide-react";
import type { ComponentProps } from "react";

type SearchFieldSize = "default" | "sm";

export type SearchFieldProps = Omit<
  ComponentProps<"input">,
  "type" | "onChange" | "size" | "value"
> & {
  value: string;
  onValueChange: (value: string) => void;
  /** Show a trailing spinner (e.g. while filters are pending). */
  pending?: boolean;
  /** Show a clear button when `value` is non-empty (ignored while pending). */
  clearable?: boolean;
  size?: SearchFieldSize;
  /** Classes for the outer InputGroup (border/bg live here). */
  containerClassName?: string;
};

/** Leading-icon search — shadcn InputGroup + addons. */
export const SearchField = ({
  value,
  onValueChange,
  pending = false,
  clearable = false,
  size = "default",
  containerClassName,
  className,
  "aria-label": ariaLabel,
  placeholder,
  id,
  name,
  ...props
}: SearchFieldProps) => {
  const showClear = clearable && !pending && value.length > 0;

  return (
    <InputGroup
      className={cn(size === "sm" && "h-8", containerClassName, className)}
    >
      <InputGroupAddon align="inline-start">
        <Search
          className={cn(size === "sm" && "size-3.5 text-muted-foreground/50")}
          aria-hidden
        />
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        name={name}
        type="search"
        autoComplete="off"
        aria-label={ariaLabel ?? placeholder}
        placeholder={placeholder}
        className={cn(size === "sm" && "text-xs")}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        {...props}
      />
      {pending ? (
        <InputGroupAddon align="inline-end">
          <Loader2 className="size-4 animate-spin" aria-hidden />
        </InputGroupAddon>
      ) : showClear ? (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => onValueChange("")}
          >
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
};
