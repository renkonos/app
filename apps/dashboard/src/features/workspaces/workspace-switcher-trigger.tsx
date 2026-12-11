import {
  Button,
  cn,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useSidebar,
} from "@renkonos/ui";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { WorkspaceAvatar } from "./workspace-avatar";

type HeaderTriggerProps = {
  variant: "header";
  label: string;
  workspaceId?: string;
  className?: string;
} & Omit<ComponentProps<typeof Button>, "variant" | "size" | "children">;

type SidebarTriggerProps = {
  variant: "sidebar";
  label: string;
  workspaceId?: string;
  className?: string;
} & Omit<ComponentProps<"button">, "children" | "type">;

export type WorkspaceSwitcherTriggerProps =
  | HeaderTriggerProps
  | SidebarTriggerProps;

function SidebarWorkspaceTrigger({
  label,
  workspaceId,
  className,
  ...rest
}: Omit<SidebarTriggerProps, "variant">) {
  const { state, isMobile } = useSidebar();
  const collapsed = !isMobile && state === "collapsed";

  const trigger = (
    <button
      type="button"
      {...rest}
      className={cn(
        "ring-sidebar-ring hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2",
        "flex min-h-11 w-full items-center gap-2 rounded-md p-2 text-left text-sm outline-hidden",
        "transition-[width,height,padding] duration-200",
        "group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0!",
        className,
      )}
      aria-label={`Switch workspace (${label})`}
    >
      <WorkspaceAvatar
        id={workspaceId}
        name={label}
        className={cn(
          "size-6 bg-muted",
          // Explicit size (not size-full) so % radius resolves on a square box
          // when the icon-rail button collapses to size-8.
          "group-data-[collapsible=icon]:size-8",
        )}
      />
      <span className="truncate font-mono text-[11px] uppercase tracking-widest group-data-[collapsible=icon]:hidden">
        {label}
      </span>
      <ChevronDown
        className="ml-auto size-3.5 opacity-60 group-data-[collapsible=icon]:hidden"
        aria-hidden
      />
    </button>
  );

  return !collapsed ? (
    trigger
  ) : (
    <Tooltip>
      <TooltipTrigger render={trigger} />
      <TooltipContent side="right" sideOffset={12}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function WorkspaceSwitcherTrigger(props: WorkspaceSwitcherTriggerProps) {
  if (props.variant === "sidebar") {
    const { label, workspaceId, className, variant: _variant, ...rest } = props;
    return (
      <SidebarWorkspaceTrigger
        label={label}
        workspaceId={workspaceId}
        className={className}
        {...rest}
      />
    );
  }

  const { label, workspaceId, className, variant: _variant, ...rest } = props;
  return (
    <Button
      variant="outline"
      size="sm"
      {...rest}
      className={cn(
        "h-8 cursor-pointer gap-2 border-border/60 hover:bg-accent",
        className,
      )}
      aria-label="Switch workspace"
    >
      <WorkspaceAvatar id={workspaceId} name={label} className="size-5" />
      <span className="hidden max-w-32 truncate font-mono text-xs font-medium sm:inline">
        {label}
      </span>
      <ChevronDown className="size-3.5 shrink-0 opacity-50" aria-hidden />
    </Button>
  );
}
