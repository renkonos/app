import type * as React from "react";
import { cn } from "../../lib/utils";

/**
 * Mono-uppercase-tracking-widest microlabel — the dashboard's recurring
 * label motif. One canonical size + tracking so labels don't drift.
 *
 * Used in: card descriptions / hint rows / row meta / status pills /
 * field labels — anywhere a tiny categorical caption is needed.
 *
 * Don't reach for this for body copy; use `text-sm text-muted-foreground`
 * for descriptive prose.
 */
export type MetaLabelProps = React.HTMLAttributes<HTMLSpanElement> & {
  as?: "span" | "div" | "p" | "dt" | "dd" | "label" | "h2" | "h3" | "h4" | "h5";
};

/**
 * The motif itself, for the cases that can't render a `MetaLabel` element —
 * composing it onto a component that owns its own tag (a shadcn `Marker`,
 * say). Prefer the component; reach for the classes to avoid re-typing the
 * string, which is how the motif drifts.
 */
export const META_LABEL_CLASSES =
  "font-mono text-[11px] uppercase tracking-widest text-muted-foreground";

export const MetaLabel = ({
  as: Tag = "span",
  className,
  ...props
}: MetaLabelProps) => (
  <Tag className={cn(META_LABEL_CLASSES, className)} {...props} />
);

/**
 * Mono ID chip — short hash / id rendered as a pill. Single canonical
 * styling so every "abc1" or "fa3e9d" looks the same across the app.
 *
 * Truncate at the call site; the chip doesn't pre-truncate.
 */
export type IdChipProps = React.HTMLAttributes<HTMLElement>;

export const IdChip = ({ className, children, ...props }: IdChipProps) => (
  <code
    className={cn(
      "rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground",
      className,
    )}
    {...props}
  >
    {children}
  </code>
);
