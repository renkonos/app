import { describe, expect, test } from "bun:test";
import {
  buildFilteredGraphData,
  decorateGraphData,
} from "./build-filtered-graph-data";
import {
  type GraphNode,
  type GraphPayload,
  linkEndpointId,
  linkEndpointNode,
} from "./types";

const payload: GraphPayload = {
  nodes: [
    { id: "a", name: "Alpha", type: "Person" },
    { id: "b", name: "Beta" },
    { id: "c", name: "Gamma", type: "Tool" },
    { id: "d", name: "Delta", type: "Tool" },
  ],
  links: [
    { source: "a", target: "b", type: "KNOWS" },
    { source: "b", target: "c" },
  ],
};

const noFocus = { focusNodeId: null, focusHops: 1 };

describe("decorateGraphData", () => {
  test("decorates nodes with defaults, degree-driven val, and color", () => {
    const base = decorateGraphData(payload);

    const byId = new Map(base.nodes.map((n) => [n.id, n]));
    expect(byId.get("b")?.type).toBe("Entity");
    expect(byId.get("b")?.val).toBe(1 + Math.sqrt(2));
    expect(byId.get("d")?.val).toBe(1);
    // Frequency-ranked palette: Tool (2 nodes) outranks Entity and
    // Person (1 each, alphabetical tiebreak) for the chart tokens.
    expect(byId.get("c")?.color).toBe("var(--chart-1)");
    expect(byId.get("b")?.color).toBe("var(--chart-2)");
    expect(byId.get("a")?.color).toBe("var(--chart-3)");
    expect(base.links.map((l) => l.type)).toEqual(["KNOWS", "RELATED"]);
  });
});

describe("buildFilteredGraphData", () => {
  test("passes node and link references through unchanged when no filter is active", () => {
    const base = decorateGraphData(payload);
    const result = buildFilteredGraphData(base, "", noFocus, true);

    expect(result.nodes).toBe(base.nodes);
    expect(result.links).toBe(base.links);
    expect(result.matchedIds.size).toBe(0);
  });

  test("hides isolated nodes by default and reports how many", () => {
    const base = decorateGraphData(payload);
    const result = buildFilteredGraphData(base, "", noFocus);

    // "d" has no links; it would stretch the layout's bounding box for nothing.
    expect(result.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c"]);
    expect(result.isolatedCount).toBe(1);
    // Object identity survives the filter — force-graph keeps coordinates on
    // these, so only the array is new.
    for (const node of result.nodes) expect(base.nodes).toContain(node);
  });

  test("an explicit name search still reaches isolated nodes", () => {
    const base = decorateGraphData(payload);
    const result = buildFilteredGraphData(base, "delta", noFocus);

    expect(result.matchedIds).toEqual(new Set(["d"]));
  });

  test("filtering subsets the same decorated references (no fresh copies)", () => {
    const base = decorateGraphData(payload);
    const result = buildFilteredGraphData(base, "alpha", noFocus);

    expect(result.matchedIds).toEqual(new Set(["a"]));
    // Match + 1-hop neighbor pulled in for context.
    expect(result.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    for (const node of result.nodes) {
      expect(base.nodes).toContain(node);
    }
    for (const link of result.links) {
      expect(base.links).toContain(link);
    }
  });

  test("focus restricts the graph to the BFS neighborhood", () => {
    const base = decorateGraphData(payload);
    const result = buildFilteredGraphData(base, "", {
      focusNodeId: "a",
      focusHops: 1,
    });

    expect(result.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(result.links).toHaveLength(1);
  });

  test("treats an unresolvable focus id as no focus instead of blanking the graph", () => {
    const base = decorateGraphData(payload);
    const result = buildFilteredGraphData(
      base,
      "",
      { focusNodeId: "missing-after-workspace-switch", focusHops: 2 },
      true,
    );

    expect(result.nodes).toBe(base.nodes);
    expect(result.links).toBe(base.links);
  });

  test("filters hydrated links after force-graph swaps ids for node refs", () => {
    const base = decorateGraphData(payload);
    // Simulate force-graph's in-place hydration of link endpoints.
    const byId = new Map(base.nodes.map((n) => [n.id, n]));
    for (const link of base.links) {
      link.source = byId.get(linkEndpointId(link.source)) ?? link.source;
      link.target = byId.get(linkEndpointId(link.target)) ?? link.target;
    }

    const result = buildFilteredGraphData(base, "", {
      focusNodeId: "a",
      focusHops: 1,
    });
    expect(result.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(result.links).toHaveLength(1);
  });
});

describe("link endpoint helpers", () => {
  const node: GraphNode = {
    id: "a",
    name: "Alpha",
    type: "Person",
    val: 1,
    color: "red",
    degree: 1,
  };

  test("linkEndpointId reads ids from raw and hydrated endpoints", () => {
    expect(linkEndpointId("a")).toBe("a");
    expect(linkEndpointId(node)).toBe("a");
  });

  test("linkEndpointNode only yields hydrated nodes", () => {
    expect(linkEndpointNode("a")).toBeNull();
    expect(linkEndpointNode(node)).toBe(node);
  });
});
