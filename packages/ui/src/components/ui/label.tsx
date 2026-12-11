"use client";

import type * as React from "react";

import { cn } from "../../lib/utils";

// htmlFor is typically set by the parent when using this component.
const Label = ({ className, ...props }: React.ComponentProps<"label">) => (
  // biome-ignore lint/a11y/noLabelWithoutControl: generic label, association via htmlFor from parent
  <label
    data-slot="label"
    className={cn(
      "gap-2 text-sm leading-none font-medium group-data-[disabled=true]:opacity-50 peer-disabled:opacity-50 flex items-center select-none group-data-[disabled=true]:pointer-events-none peer-disabled:cursor-not-allowed",
      className,
    )}
    {...props}
  />
);

export { Label };
