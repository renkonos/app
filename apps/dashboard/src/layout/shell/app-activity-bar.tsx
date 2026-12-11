import {
  ActivityBar,
  ActivityItem,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  useSidebar,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { useAppState } from "~/providers/app-state";
import { isNavItemActive, NAV_ITEMS, SETTINGS_NAV_ITEM } from "./nav-items";
import { SidebarLogo } from "./sidebar-logo";

type AppActivityBarProps = {
  readonly path: string;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
};

type PathProps = {
  readonly path: string;
};

function ActivityNavItems({ path }: PathProps) {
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
              <ActivityItem
                key={item.to}
                label={item.label}
                active={isActive}
                link={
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
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function ActivitySettingsItem({ path }: PathProps) {
  const { workspaceId } = useAppState();
  const SettingsIcon = SETTINGS_NAV_ITEM.icon;
  const active = isNavItemActive(SETTINGS_NAV_ITEM, path);

  return (
    <SidebarMenu className="gap-0">
      <ActivityItem
        label={SETTINGS_NAV_ITEM.label}
        active={active}
        link={
          <Link
            to={SETTINGS_NAV_ITEM.to}
            params={{ workspaceId }}
            aria-current={active ? "page" : undefined}
          >
            <SettingsIcon aria-hidden />
            <span>{SETTINGS_NAV_ITEM.label}</span>
          </Link>
        }
      />
    </SidebarMenu>
  );
}

export function AppActivityBar({
  path,
  expanded,
  onExpandedChange,
}: AppActivityBarProps) {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();

  return isMobile ? (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetContent
        side="left"
        showCloseButton={false}
        className="w-72 gap-0 bg-sidebar p-0 text-sidebar-foreground"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Navigation</SheetTitle>
          <SheetDescription>RenkonOS navigation menu.</SheetDescription>
        </SheetHeader>
        <div className="flex h-full flex-col">
          <div className="flex h-12 shrink-0 items-center border-b border-sidebar-border">
            <SidebarLogo />
          </div>
          <div className="flex-1 overflow-y-auto">
            <ActivityNavItems path={path} />
          </div>
          <div className="border-t border-sidebar-border py-1">
            <ActivitySettingsItem path={path} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  ) : (
    <ActivityBar
      header={<SidebarLogo />}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      footer={<ActivitySettingsItem path={path} />}
    >
      <ActivityNavItems path={path} />
    </ActivityBar>
  );
}
