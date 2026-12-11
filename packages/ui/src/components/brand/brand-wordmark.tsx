import type * as React from "react";
import { cn } from "../../lib/utils";

const PRODUCT_STEM = "Renkon";
const PRODUCT_SUFFIX = "OS";

type BrandWordmarkProps = React.HTMLAttributes<HTMLElement> & {
  as?: "span" | "div" | "h1" | "h2" | "p";
};

/**
 * Product wordmark — Japandi duotone lockup.
 * Stem in foreground, "OS" in muted-foreground (see renkonos_logo_japandi).
 * Inherit font/size/weight from parent; only color split is owned here.
 */
export const BrandWordmark = ({
  as: Tag = "span",
  className,
  ...props
}: BrandWordmarkProps) => (
  <Tag className={cn("text-foreground", className)} {...props}>
    <span>{PRODUCT_STEM}</span>
    <span className="text-muted-foreground">{PRODUCT_SUFFIX}</span>
  </Tag>
);
