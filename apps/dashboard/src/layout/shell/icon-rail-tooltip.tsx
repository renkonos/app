import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useSidebar,
} from "@renkonos/ui";

type IconRailTooltipProps = {
  label: string;
  children: React.ReactElement;
};

/**
 * Shows a right-side tooltip only in the collapsed icon rail.
 * Prefer this over SidebarMenuButton's `tooltip` when `render={Link}` —
 * that API replaces the link with TooltipTrigger.
 */
export function IconRailTooltip({ label, children }: IconRailTooltipProps) {
  const { state, isMobile } = useSidebar();
  return isMobile || state !== "collapsed" ? (
    children
  ) : (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right" sideOffset={12}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
