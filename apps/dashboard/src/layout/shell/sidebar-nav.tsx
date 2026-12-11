import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { useAppState } from "~/providers/app-state";
import { IconRailTooltip } from "./icon-rail-tooltip";
import { isNavItemActive, NAV_ITEMS } from "./nav-items";
import { RailMenuButton } from "./rail-menu-button";

type SidebarNavProps = {
  path: string;
};

export const SidebarNav = ({ path }: SidebarNavProps) => {
  const { workspaceId } = useAppState();
  return (
    <SidebarGroup className="p-0 py-2 group-data-[collapsible=icon]:py-1">
      <SidebarGroupLabel className="px-4 font-mono text-[11px] uppercase tracking-widest">
        Navigation
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0">
          {NAV_ITEMS.map((item) => {
            const isActive = isNavItemActive(item, path);
            const Icon = item.icon;
            return (
              <SidebarMenuItem key={item.to}>
                <IconRailTooltip label={item.label}>
                  <RailMenuButton
                    isActive={isActive}
                    render={
                      <Link
                        to={item.to}
                        params={{ workspaceId }}
                        aria-current={isActive ? "page" : undefined}
                      >
                        <Icon aria-hidden />
                        <span>{item.label}</span>
                      </Link>
                    }
                  />
                </IconRailTooltip>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
};
