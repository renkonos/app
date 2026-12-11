import { Badge, cn } from "@renkonos/ui";
import type {
  BeautifulMentionsMenuItemProps,
  BeautifulMentionsMenuProps,
} from "lexical-beautiful-mentions";
import { forwardRef } from "react";
/**
 * Popover panel shared by the `@` and `/` menus. Mirrors the surface of
 * `ui/command.tsx` so it reads as the same primitive as the workspace command
 * palette. Opens upward — the composer is pinned to the bottom of the
 * viewport — and the `dvh` cap keeps it clear of a software keyboard.
 */
export const ComposerMenu = forwardRef<
  HTMLUListElement,
  BeautifulMentionsMenuProps
>(({ loading, children, ...props }, ref) => (
  <ul
    ref={ref}
    className="absolute bottom-full z-50 mb-1 max-h-[min(16rem,50dvh)] w-80 overflow-x-hidden overflow-y-auto rounded-md border border-border/60 bg-popover p-1 text-popover-foreground shadow-sm"
    {...props}
  >
    {loading ? (
      <li className="px-2 py-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
        Searching…
      </li>
    ) : (
      children
    )}
  </ul>
));
ComposerMenu.displayName = "ComposerMenu";

type MenuItemData = {
  /** `@` items: "artifact" | "entity". */
  kind?: string;
  /** `@` items: artifact/entity type. `/` items: the command hint. */
  sub?: string;
  /** `/` items only. */
  hint?: string;
};

/** One suggestion row — kind badge, label, right-aligned detail. */
export const ComposerMenuItem = forwardRef<
  HTMLLIElement,
  BeautifulMentionsMenuItemProps
>(({ selected, item, itemValue, label, ...props }, ref) => {
  const data = (typeof item === "object" ? (item.data ?? {}) : {}) as
    | MenuItemData
    | Record<string, never>;
  const detail = data.sub ?? data.hint;

  return (
    <li
      ref={ref}
      // Only emit the attribute when selected: the library passes a boolean,
      // and `data-selected="false"` would still match the variant.
      data-selected={selected || undefined}
      className={cn(
        "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden",
        "text-muted-foreground data-selected:bg-muted data-selected:text-foreground",
      )}
      {...props}
    >
      {data.kind ? (
        <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
          {data.kind}
        </Badge>
      ) : null}
      <span className="min-w-0 flex-1 truncate font-mono">
        {label || itemValue}
      </span>
      {detail ? (
        <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground/80">
          {detail}
        </span>
      ) : null}
    </li>
  );
});
ComposerMenuItem.displayName = "ComposerMenuItem";
