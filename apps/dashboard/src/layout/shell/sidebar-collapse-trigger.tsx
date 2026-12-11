import { cn, useSidebar } from "@renkonos/ui";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { IconRailTooltip } from "./icon-rail-tooltip";
import { RailMenuButton } from "./rail-menu-button";

/**
 * Footer collapse/expand control for the desktop rail. Matches the rail's
 * 48px icon column so every footer control aligns vertically with nav items.
 */
export function SidebarCollapseTrigger() {
  const { toggleSidebar, state, isMobile } = useSidebar();
  if (isMobile) return null;

  const collapsed = state === "collapsed";
  const label = collapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <IconRailTooltip label={`${label} (⌘B)`}>
      <RailMenuButton
        type="button"
        data-sidebar="trigger"
        data-slot="sidebar-collapse-trigger"
        aria-label={label}
        aria-expanded={!collapsed}
        aria-keyshortcuts="Meta+B Control+B"
        className={cn(
          "text-muted-foreground hover:text-sidebar-accent-foreground",
          "transition-colors duration-200 ease-out motion-reduce:transition-none",
        )}
        onClick={toggleSidebar}
      >
        {collapsed ? (
          <PanelLeftOpen aria-hidden />
        ) : (
          <PanelLeftClose aria-hidden />
        )}
        <span>{label}</span>
      </RailMenuButton>
    </IconRailTooltip>
  );
}
