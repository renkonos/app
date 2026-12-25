import { BrandWordmark, cn, RenkonMarkIcon } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";

/**
 * Brand lockup inside the 48px (`h-12`) sidebar header datum.
 * Expanded: `px-3` centers the `size-6` (24px) mark inside the 48px icon column.
 * Collapsed: `size-12` keeps the mark at the exact same x-coordinate with zero jump.
 */
export const SidebarLogo = () => (
  <Link
    to="/"
    aria-label="RenkonOS home"
    className={cn(
      "group/logo-header relative flex h-12 min-w-0 flex-1 items-center gap-3 px-3",
      [
        "outline-hidden ring-sidebar-ring focus-visible:ring-2",
        "focus-visible:ring-inset [&_svg]:shrink-0",
      ],
      "group-data-[collapsible=icon]:size-12 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:px-0",
    )}
  >
    <RenkonMarkIcon
      className={cn(
        "size-6 shrink-0 text-foreground opacity-[0.92]",
        "transition-opacity duration-200 ease-out",
        "group-hover/logo-header:opacity-100",
        "motion-reduce:transition-none",
      )}
      aria-hidden
    />
    <div
      className={cn(
        "min-w-0 overflow-hidden text-left",
        "group-data-[collapsible=icon]:sr-only",
      )}
    >
      <BrandWordmark className="block truncate font-sans text-sm font-medium leading-tight tracking-tight" />
      <span className="block truncate font-mono text-[11px] uppercase leading-tight tracking-widest text-muted-foreground">
        Memory console
      </span>
    </div>
  </Link>
);
