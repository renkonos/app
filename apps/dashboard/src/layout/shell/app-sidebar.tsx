import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarRail,
} from "@renkonos/ui";
import { SidebarFooterBlock } from "./sidebar-footer";
import { SidebarLogo } from "./sidebar-logo";
import { SidebarNav } from "./sidebar-nav";

type AppSidebarProps = {
  path: string;
};

export const AppSidebar = ({ path }: AppSidebarProps) => (
  <Sidebar collapsible="icon" className="border-r border-sidebar-border">
    <SidebarHeader className="h-12 shrink-0 flex-row items-center gap-0 border-b border-sidebar-border p-0">
      <SidebarLogo />
    </SidebarHeader>

    <SidebarContent className="gap-0">
      <SidebarNav path={path} />
    </SidebarContent>

    <SidebarFooterBlock path={path} />

    <SidebarRail />
  </Sidebar>
);
