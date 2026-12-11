"use client";

import tw from "@styled-cva/react";
import type { LucideIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type SegmentedControlOption<TValue extends string> = {
  value: TValue;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
  /** Tooltip text when the option is disabled. Falls back to the label. */
  disabledHint?: string;
};

export type SegmentedControlProps<TValue extends string> = {
  label: string;
  value: TValue;
  options: readonly SegmentedControlOption<TValue>[];
  onChange: (value: TValue) => void;
  /** Render the label beside the icon instead of icon-only. */
  showLabels?: boolean;
  disabled?: boolean;
  className?: string;
};

const activeOptionIndex = <TValue extends string>(
  options: readonly SegmentedControlOption<TValue>[],
  value: TValue,
): number => {
  const index = options.findIndex((option) => option.value === value);
  return Math.max(index, 0);
};

const StyledFieldset = tw.fieldset(
  ["relative m-0 grid rounded-md border border-border/60 bg-muted/50", "p-0.5"],
  {
    variants: {
      $disabled: {
        true: "pointer-events-none opacity-50",
        false: "",
      },
    },
    defaultVariants: {
      $disabled: false,
    },
  },
);

const StyledThumb = tw.span`
  pointer-events-none absolute inset-y-0.5 left-0.5 rounded-sm
  bg-background shadow-sm ring-1 ring-foreground/8
  transition-transform duration-300 ease-[cubic-bezier(0.33,0,0.2,1)]
  motion-reduce:transition-none
`;

const StyledOptionButton = tw.button(
  `
    relative z-10 flex h-8 w-full items-center justify-center gap-1.5
    rounded-sm px-2 text-muted-foreground transition-colors
    hover:text-foreground focus-visible:outline-none
    focus-visible:ring-2 focus-visible:ring-ring
    disabled:pointer-events-none disabled:opacity-40
  `,
  {
    variants: {
      $selected: {
        true: "text-foreground",
        false: "",
      },
    },
    defaultVariants: {
      $selected: false,
    },
  },
);

export function SegmentedControl<TValue extends string>({
  label,
  value,
  options,
  onChange,
  showLabels = false,
  disabled = false,
  className,
}: SegmentedControlProps<TValue>) {
  const activeIndex = activeOptionIndex(options, value);
  const thumbWidth = `calc((100% - 4px) / ${options.length})`;

  return (
    <StyledFieldset
      $disabled={disabled}
      className={className}
      style={{
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      }}
      disabled={disabled}
    >
      <legend className="sr-only">{label}</legend>
      <StyledThumb
        aria-hidden
        style={{
          width: thumbWidth,
          transform: `translateX(calc(${activeIndex} * 100%))`,
        }}
      />
      {options.map((option) => {
        const Icon = option.icon;
        const selected = value === option.value;
        const tooltip = option.disabled
          ? (option.disabledHint ?? option.label)
          : option.label;

        const button = (
          <StyledOptionButton
            type="button"
            aria-pressed={selected}
            aria-label={option.label}
            disabled={option.disabled}
            $selected={selected}
            onClick={() => {
              if (option.disabled) return;
              onChange(option.value);
            }}
          >
            {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden /> : null}
            {showLabels ? (
              <span className="truncate text-xs font-medium">
                {option.label}
              </span>
            ) : null}
          </StyledOptionButton>
        );

        return (
          <div key={option.value} className="min-w-0">
            <Tooltip>
              <TooltipTrigger
                render={
                  option.disabled ? (
                    <span className="flex w-full cursor-not-allowed">
                      {button}
                    </span>
                  ) : (
                    button
                  )
                }
              />
              <TooltipContent side="bottom">{tooltip}</TooltipContent>
            </Tooltip>
          </div>
        );
      })}
    </StyledFieldset>
  );
}
