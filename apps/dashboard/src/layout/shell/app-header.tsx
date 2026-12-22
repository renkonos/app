import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  SidebarTrigger,
  ThemePicker,
} from "@renkonos/ui";
import tw from "@styled-cva/react";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { CommandMenu } from "~/components/command-menu";
import { UserMenu } from "~/features/auth/user-menu";
import { WorkspaceSwitcher } from "~/features/workspaces/workspace-switcher";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { useAppState } from "~/providers/app-state";
import { resolveRouteTrail } from "./nav-items";

/** Below `sm` a nested page shows only its own crumb. */
const RootCrumb = tw(BreadcrumbItem, "min-w-0", {
  variants: { $nested: "hidden sm:inline-flex" },
});

const CrumbSeparator = tw(BreadcrumbSeparator, "", {
  variants: { $first: "hidden sm:block" },
});

const Bar = tw.header`
  z-10 flex h-12 shrink-0 items-stretch border-b border-border bg-sidebar
`;

const Cell = tw.div("flex min-w-0 items-center px-3 lg:px-4", {
  variants: {
    $cell: {
      start: "border-r border-border md:hidden",
      trail: "flex-1",
      end: "ml-auto shrink-0 gap-2 border-l border-border",
    },
  },
  defaultVariants: { $cell: "trail" },
});

type AppHeaderProps = {
  path: string;
};

export function AppHeader({ path }: AppHeaderProps) {
  const { workspaces } = useRootLoaderData();
  const { workspaceId } = useAppState();
  const active = workspaces.find((w) => w.id === workspaceId);
  const trail = resolveRouteTrail(path);

  return (
    <Bar>
      <Cell $cell="start">
        <SidebarTrigger aria-label="Open sidebar" />
      </Cell>

      <Cell $cell="trail">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap text-sm">
            <RootCrumb $nested={trail.length > 0}>
              {trail.length > 0 && path !== "/" ? (
                <BreadcrumbLink
                  className="truncate"
                  render={
                    <Link to="/w/$workspaceId" params={{ workspaceId }} />
                  }
                >
                  {active?.name ?? "Workspace"}
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="truncate font-medium">
                  {active?.name ?? "Workspace"}
                </BreadcrumbPage>
              )}
            </RootCrumb>

            {trail.map((crumb, index) => (
              <Fragment key={crumb.label}>
                <CrumbSeparator $first={index === 0} />
                <BreadcrumbItem className="min-w-0">
                  {crumb.to ? (
                    <BreadcrumbLink
                      className="truncate"
                      render={<Link to={crumb.to} params={{ workspaceId }} />}
                    >
                      {crumb.label}
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage className="truncate font-medium">
                      {crumb.label}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      </Cell>

      <Cell $cell="end">
        <CommandMenu />
        <WorkspaceSwitcher workspaces={workspaces} variant="header" />
        <div className="hidden sm:flex">
          <ThemePicker />
        </div>
        <UserMenu />
      </Cell>
    </Bar>
  );
}
