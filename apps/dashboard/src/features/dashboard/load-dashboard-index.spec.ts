import { describe, expect, it, mock } from "bun:test";
import { DEFAULT_WORKSPACE_ID } from "@renkonos/core";
import {
  type DashboardIndexDeps,
  loadDashboardIndexWithDeps,
} from "./load-dashboard-index";

const stats = {
  artifacts: 10,
  chunks: 20,
  embeddings: 30,
  entities: 40,
  relations: 50,
  databaseSizeBytes: 9_007_199_254_740_992,
};

const driftPayload = {
  since: new Date(0),
  artifacts: { total: 0, items: [] },
  entities: {
    total: 2,
    items: [
      {
        id: "e1",
        name: "Alpha",
        type: "concept",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "e2",
        name: "Beta",
        type: "concept",
        createdAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  },
  relations: {
    total: 1,
    items: [
      {
        id: "r1",
        type: "related",
        fromId: "e1",
        toId: "e2",
        fromName: "Alpha",
        toName: "Beta",
        createdAt: "2026-01-03T00:00:00.000Z",
      },
    ],
  },
};

const shapePayload = {
  entityTypes: [
    { type: "Person", count: 12 },
    { type: "Location", count: 5 },
  ],
  entityTimeline: [
    { day: "2026-01-01", count: 0 },
    { day: "2026-01-02", count: 17 },
  ],
};

describe("loadDashboardIndexWithDeps", () => {
  it("returns stats and drift-sourced recent activity", async () => {
    const getWorkspaceStats = mock(async () => stats);
    const getWorkspaceDrift = mock(async () => driftPayload);
    const getWorkspaceShape = mock(async () => shapePayload);

    const deps: DashboardIndexDeps = {
      getWorkspaceStats:
        getWorkspaceStats as unknown as DashboardIndexDeps["getWorkspaceStats"],
      getWorkspaceDrift:
        getWorkspaceDrift as unknown as DashboardIndexDeps["getWorkspaceDrift"],
      getWorkspaceShape:
        getWorkspaceShape as unknown as DashboardIndexDeps["getWorkspaceShape"],
    };

    const data = await loadDashboardIndexWithDeps(deps, DEFAULT_WORKSPACE_ID);

    expect(data.stats).toEqual(stats);
    expect(data.shape).toEqual(shapePayload);
    expect(data.recentEntities).toHaveLength(2);
    expect(data.recentRelations).toHaveLength(1);
    expect(getWorkspaceStats).toHaveBeenCalledWith({
      data: { workspaceId: DEFAULT_WORKSPACE_ID },
    });
    expect(getWorkspaceDrift).toHaveBeenCalled();
  });

  it("propagates dependency failures to the route", async () => {
    const deps: DashboardIndexDeps = {
      getWorkspaceStats: (async () => {
        throw new Error("stats unavailable");
      }) as unknown as DashboardIndexDeps["getWorkspaceStats"],
      getWorkspaceDrift: (async () =>
        driftPayload) as unknown as DashboardIndexDeps["getWorkspaceDrift"],
      getWorkspaceShape: (async () =>
        shapePayload) as unknown as DashboardIndexDeps["getWorkspaceShape"],
    };

    await expect(
      loadDashboardIndexWithDeps(deps, DEFAULT_WORKSPACE_ID),
    ).rejects.toThrow("stats unavailable");
  });
});
