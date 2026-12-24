"use client";

import tw, { type VariantProps } from "@styled-cva/react";
import { AlertCircle, AlertTriangle, Info } from "lucide-react";
import type React from "react";
import { Button } from "./ui/button";

const StyledSystemMessage = tw.div(
  [
    "flex flex-row items-center gap-3 rounded-lg border py-2 pr-2 pl-3",
    "text-foreground",
  ],
  {
    variants: {
      $variant: {
        action: "border-border [&_svg]:text-muted-foreground",
        error: "border-destructive/40 [&_svg]:text-destructive",
        warning: "border-status-active/40 [&_svg]:text-status-active",
      },
      $fill: { true: "border-transparent", false: "" },
    },
    compoundVariants: [
      { $variant: "action", $fill: true, class: "bg-muted/40" },
      { $variant: "error", $fill: true, class: "bg-destructive/10" },
      { $variant: "warning", $fill: true, class: "bg-status-active/10" },
    ],
    defaultVariants: {
      $variant: "action",
      $fill: false,
    },
  },
);

export type SystemMessageProps = React.ComponentProps<"div"> &
  VariantProps<typeof StyledSystemMessage> & {
    variant?: "action" | "error" | "warning";
    fill?: boolean;
    icon?: React.ReactNode;
    isIconHidden?: boolean;
    cta?: {
      label: string;
      onClick?: () => void;
      variant?: "solid" | "outline" | "ghost";
    };
  };

export function SystemMessage({
  children,
  variant = "action",
  fill = false,
  icon,
  isIconHidden = false,
  cta,
  className,
  ...props
}: SystemMessageProps) {
  const getDefaultIcon = () => {
    if (isIconHidden) return null;

    switch (variant) {
      case "error":
        return <AlertCircle className="size-4" />;
      case "warning":
        return <AlertTriangle className="size-4" />;
      default:
        return <Info className="size-4" />;
    }
  };

  const getIconToShow = () => {
    if (isIconHidden) return null;
    if (icon) return icon;
    return getDefaultIcon();
  };

  const shouldShowIcon = getIconToShow() !== null;

  return (
    <StyledSystemMessage
      $variant={variant}
      $fill={fill}
      className={className}
      {...props}
    >
      <div className="flex flex-1 flex-row items-center gap-3 leading-normal">
        {shouldShowIcon && (
          <div className="flex h-[1lh] shrink-0 items-center justify-center self-start">
            {getIconToShow()}
          </div>
        )}

        <div className="flex min-w-0 flex-1 items-center">
          <div className="text-sm">{children}</div>
        </div>
      </div>

      {cta && (
        <Button variant="outline" size="sm" onClick={cta.onClick}>
          {cta.label}
        </Button>
      )}
    </StyledSystemMessage>
  );
}
