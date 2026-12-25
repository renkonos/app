import {
  ChatIcon,
  EntitiesIcon,
  EvalsIcon,
  GraphIcon,
  OverviewIcon,
  PodcastIcon,
  SettingsIcon,
  SourcesIcon,
} from "@renkonos/ui";
import type { LucideIcon } from "lucide-react";

export type ShellNavItem = {
  readonly to:
    | "/w/$workspaceId"
    | "/w/$workspaceId/chat"
    | "/w/$workspaceId/artifacts"
    | "/w/$workspaceId/entities"
    | "/w/$workspaceId/graph"
    | "/w/$workspaceId/evals"
    | "/w/$workspaceId/podcast"
    | "/w/$workspaceId/settings";
  readonly label: string;
  readonly icon: LucideIcon;
  readonly match?: (path: string) => boolean;
};

export type RouteCrumb = {
  readonly label: string;
  readonly to?: ShellNavItem["to"];
};

export const NAV_ITEMS: readonly ShellNavItem[] = [
  { to: "/w/$workspaceId", label: "Overview", icon: OverviewIcon },
  {
    to: "/w/$workspaceId/chat",
    label: "Chat",
    icon: ChatIcon,
    match: (p) => p.startsWith("/chat"),
  },
  {
    to: "/w/$workspaceId/artifacts",
    label: "Sources",
    icon: SourcesIcon,
    // Ingestion is "+ Add source" inside Sources, so its route highlights Sources too.
    match: (p) => p.startsWith("/artifacts") || p === "/ingestion",
  },
  {
    to: "/w/$workspaceId/entities",
    label: "Entities",
    icon: EntitiesIcon,
    match: (p) => p === "/entities",
  },
  {
    to: "/w/$workspaceId/graph",
    label: "Graph",
    icon: GraphIcon,
    match: (p) => p === "/graph",
  },
  {
    to: "/w/$workspaceId/evals",
    label: "Evals",
    icon: EvalsIcon,
    match: (p) => p === "/evals" || p.startsWith("/evals/"),
  },
  {
    to: "/w/$workspaceId/podcast",
    label: "Podcast",
    icon: PodcastIcon,
    match: (p) => p === "/podcast",
  },
];

export const SETTINGS_NAV_ITEM: ShellNavItem = {
  to: "/w/$workspaceId/settings",
  label: "Settings",
  icon: SettingsIcon,
  match: (p) => p === "/settings",
};

export const isNavItemActive = (item: ShellNavItem, path: string): boolean =>
  item.match ? item.match(path) : path === "/";

const EXACT_TRAILS: ReadonlyMap<string, readonly RouteCrumb[]> = new Map([
  ["/", [{ label: "Overview" }]],
  ["", [{ label: "Overview" }]],
  ["/settings", [{ label: "Settings" }]],
  [
    "/ingestion",
    [
      { label: "Sources", to: "/w/$workspaceId/artifacts" },
      { label: "Add source" },
    ],
  ],
]);

/**
 * Derive the header breadcrumb trail from a workspace-relative path.
 * Returns one crumb on top-level sections and two crumbs on detail sub-routes.
 */
export function resolveRouteTrail(path: string): readonly RouteCrumb[] {
  const exact = EXACT_TRAILS.get(path);
  if (exact) return exact;
  if (path.startsWith("/artifacts/")) {
    return [
      { label: "Sources", to: "/w/$workspaceId/artifacts" },
      { label: "Artifact" },
    ];
  }
  if (path.startsWith("/evals/")) {
    return [{ label: "Evals", to: "/w/$workspaceId/evals" }, { label: "Run" }];
  }

  const matched = NAV_ITEMS.find((item) => isNavItemActive(item, path));
  return matched ? [{ label: matched.label }] : [];
}
