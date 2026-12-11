import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type IconActionProps = Omit<
  ComponentProps<typeof Button>,
  "aria-label"
> & {
  readonly label: string;
  readonly tip?: string;
  readonly tipSide?: ComponentProps<typeof TooltipContent>["side"];
  readonly tipOffset?: number;
};

const DISABLED_STYLES =
  "data-disabled:cursor-not-allowed data-disabled:opacity-50 data-disabled:text-muted-foreground data-disabled:hover:bg-transparent data-disabled:hover:text-muted-foreground";

export const IconAction = ({
  label,
  tip = label,
  tipSide,
  tipOffset,
  children,
  className,
  ...props
}: IconActionProps) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-xs"
          focusableWhenDisabled
          aria-label={label}
          className={cn(DISABLED_STYLES, className)}
          {...props}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent side={tipSide} sideOffset={tipOffset}>
      {tip}
    </TooltipContent>
  </Tooltip>
);
