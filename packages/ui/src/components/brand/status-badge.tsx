import tw from "@styled-cva/react";

/**
 * Semantic status chip (healthy / in-progress / bad). Built with
 * @styled-cva/react so we don't extend shadcn Badge with app variants.
 * Tokens: `--status-healthy`, `--status-active`, `--destructive`.
 */
export const StatusBadge = tw.span(
  [
    // h-5 capsule: end-cap radius = 10px. Leading size-3 (12px) icon + pl-1
    // (4px) centers the mark in that end-cap — (20 - 12) / 2 = 4.
    "inline-flex h-5 w-fit items-center justify-center gap-1 rounded-full",
    "border border-transparent px-2 py-0.5 text-xs font-medium capitalize",
    "has-data-[icon=inline-start]:pl-1 has-data-[icon=inline-end]:pr-1",
    "[&>svg]:pointer-events-none [&>svg]:size-3 [&>svg]:shrink-0",
    "[&_[data-slot=renkon-spinner]]:size-3",
    "[&_[data-slot=renkon-spinner]]:shrink-0",
  ],
  {
    variants: {
      $status: {
        online:
          "bg-status-healthy/15 text-status-healthy dark:bg-status-healthy/20",
        active:
          "bg-status-active/15 text-status-active dark:bg-status-active/20",
        offline: "bg-destructive/10 text-destructive dark:bg-destructive/20",
      },
    },
    defaultVariants: {
      $status: "online",
    },
  },
);
