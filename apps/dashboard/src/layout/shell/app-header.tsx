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
import { Link, useMatches } from "@tanstack/react-router";
import { Fragment } from "react";
import { CommandMenu } from "~/components/command-menu";
import { UserMenu } from "~/features/auth/user-menu";
import { WorkspaceSwitcher } from "~/features/workspaces/workspace-switcher";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { useAppState } from "~/providers/app-state";
import { resolveRouteTrail } from "./nav-items";

const Bar = tw.header`
  z-10 flex h-12 shrink-0 items-stretch border-b border-border bg-sidebar
`;

const Cell = tw.div("flex min-w-0 items-center px-3 lg:px-4", {
  variants: {
    $cell: {
      start: "border-r border-border md:hidden",
      trail: "flex-1",
      end: "ml-auto shrink-0 gap-1",
    },
  },
  defaultVariants: { $cell: "trail" },
});

/** The open conversation, which is the last crumb of the chat page. */
const useChatTitle = () =>
  useMatches({
    select: (matches) =>
      matches.find((m) => m.routeId === "/w/$workspaceId/chat")?.loaderData
        ?.active?.title,
  });

type AppHeaderProps = {
  path: string;
};

export function AppHeader({ path }: AppHeaderProps) {
  const { workspaces } = useRootLoaderData();
  const { workspaceId } = useAppState();
  const trail = resolveRouteTrail(path);
  const chatTitle = useChatTitle();

  return (
    <Bar>
      <Cell $cell="start">
        <SidebarTrigger aria-label="Open sidebar" />
      </Cell>

      <Cell $cell="trail">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap text-sm">
            <BreadcrumbItem>
              <WorkspaceSwitcher
                workspaces={workspaces}
                variant="header"
                align="start"
              />
            </BreadcrumbItem>

            {trail.map((crumb) => (
              <Fragment key={crumb.label}>
                <BreadcrumbSeparator />
                <BreadcrumbItem className="min-w-0">
                  {crumb.to ? (
                    <BreadcrumbLink
                      className="truncate"
                      render={<Link to={crumb.to} params={{ workspaceId }} />}
                    >
                      {crumb.label}
                    </BreadcrumbLink>
                  ) : chatTitle ? (
                    <span>{crumb.label}</span>
                  ) : (
                    <BreadcrumbPage className="truncate font-medium">
                      {crumb.label}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}

            {chatTitle && (
              <>
                <BreadcrumbSeparator className="max-md:hidden" />
                <BreadcrumbItem className="min-w-0 max-md:hidden">
                  <BreadcrumbPage className="truncate font-medium">
                    {chatTitle}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </>
            )}
          </BreadcrumbList>
        </Breadcrumb>
      </Cell>

      <Cell $cell="end">
        <CommandMenu />
        <div className="hidden sm:flex">
          <ThemePicker />
        </div>
        <UserMenu />
      </Cell>
    </Bar>
  );
}
