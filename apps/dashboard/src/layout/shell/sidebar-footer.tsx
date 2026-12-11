import { SidebarFooter, SidebarMenu, SidebarMenuItem } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { useAppState } from "~/providers/app-state";
import { IconRailTooltip } from "./icon-rail-tooltip";
import { isNavItemActive, SETTINGS_NAV_ITEM } from "./nav-items";
import { RailMenuButton } from "./rail-menu-button";
import { SidebarCollapseTrigger } from "./sidebar-collapse-trigger";

type SidebarFooterBlockProps = {
  path: string;
};

export function SidebarFooterBlock({ path }: SidebarFooterBlockProps) {
  const { workspaceId } = useAppState();
  const SettingsIcon = SETTINGS_NAV_ITEM.icon;
  const settingsActive = isNavItemActive(SETTINGS_NAV_ITEM, path);

  return (
    <SidebarFooter className="mt-auto border-t border-sidebar-border p-0 py-1">
      <SidebarMenu className="gap-0">
        <SidebarMenuItem>
          <IconRailTooltip label={SETTINGS_NAV_ITEM.label}>
            <RailMenuButton
              isActive={settingsActive}
              render={
                <Link
                  to={SETTINGS_NAV_ITEM.to}
                  params={{ workspaceId }}
                  aria-current={settingsActive ? "page" : undefined}
                >
                  <SettingsIcon aria-hidden />
                  <span>{SETTINGS_NAV_ITEM.label}</span>
                </Link>
              }
            />
          </IconRailTooltip>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarCollapseTrigger />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  );
}
