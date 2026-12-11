import { describe, expect, test } from "bun:test";
import {
  isNavItemActive,
  NAV_ITEMS,
  type RouteCrumb,
  resolveRouteTrail,
  SETTINGS_NAV_ITEM,
} from "./nav-items";

const TRAIL_CASES: readonly (readonly [string, readonly RouteCrumb[]])[] = [
  ["/", [{ label: "Overview" }]],
  ["/chat", [{ label: "Chat" }]],
  ["/artifacts", [{ label: "Sources" }]],
  [
    "/artifacts/art_123",
    [
      { label: "Sources", to: "/w/$workspaceId/artifacts" },
      { label: "Artifact" },
    ],
  ],
  [
    "/ingestion",
    [
      { label: "Sources", to: "/w/$workspaceId/artifacts" },
      { label: "Add source" },
    ],
  ],
  ["/entities", [{ label: "Entities" }]],
  ["/graph", [{ label: "Graph" }]],
  ["/evals", [{ label: "Evals" }]],
  [
    "/evals/run_456",
    [{ label: "Evals", to: "/w/$workspaceId/evals" }, { label: "Run" }],
  ],
  ["/podcast", [{ label: "Podcast" }]],
  ["/settings", [{ label: "Settings" }]],
];

describe("resolveRouteTrail", () => {
  test.each(TRAIL_CASES)("maps %s to expected crumbs", (path, expected) => {
    expect(resolveRouteTrail(path)).toEqual(expected);
  });
});

describe("isNavItemActive", () => {
  test("highlights Sources on both /artifacts and /ingestion", () => {
    const sources = NAV_ITEMS.find((i) => i.label === "Sources");
    expect(sources).toBeDefined();
    if (!sources) return;
    expect(isNavItemActive(sources, "/artifacts")).toBe(true);
    expect(isNavItemActive(sources, "/artifacts/abc")).toBe(true);
    expect(isNavItemActive(sources, "/ingestion")).toBe(true);
    expect(isNavItemActive(sources, "/")).toBe(false);
  });

  test("highlights Settings only on /settings", () => {
    expect(isNavItemActive(SETTINGS_NAV_ITEM, "/settings")).toBe(true);
    expect(isNavItemActive(SETTINGS_NAV_ITEM, "/")).toBe(false);
  });
});
