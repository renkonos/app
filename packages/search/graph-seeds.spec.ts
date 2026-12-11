import { describe, expect, test } from "bun:test";
import type { Entity } from "@renkonos/core";
import type { EntitySimilar } from "@renkonos/storage";
import { unionGraphSeeds } from "./graph-seeds";

const entity = (id: string, name: string): Entity => ({
  id,
  workspaceId: "ws",
  name,
  type: "Concept",
  aliases: [],
  metadata: {},
});

const similar = (
  id: string,
  name: string,
  distance: number,
): EntitySimilar => ({
  ...entity(id, name),
  distance,
});

describe("unionGraphSeeds", () => {
  test("prefers LIKE seeds and fills remaining slots with semantic neighbors", () => {
    const like = [entity("a", "alpha"), entity("b", "beta")];
    const semantic = [similar("c", "charlie", 0.1), similar("d", "delta", 0.2)];
    const { seeds, scores } = unionGraphSeeds(like, semantic, 3);

    expect(seeds.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(scores.get("a")).toBe(1);
    expect(scores.get("c")).toBeCloseTo(0.9);
  });

  test("dedupes by id and keeps the higher seed score", () => {
    const like = [entity("a", "alpha")];
    const semantic = [similar("a", "alpha", 0.4)];
    const { seeds, scores } = unionGraphSeeds(like, semantic, 10);

    expect(seeds).toHaveLength(1);
    expect(scores.get("a")).toBe(1);
  });

  test("dedupes semantic duplicate of a LIKE seed", () => {
    const like = [entity("a", "alpha")];
    const semantic = [similar("a", "alpha alias", 0.05)];
    const { seeds, scores } = unionGraphSeeds(like, semantic, 10);
    expect(seeds).toHaveLength(1);
    expect(scores.get("a")).toBe(1);
  });

  test("returns empty when both sources are empty", () => {
    const { seeds, scores } = unionGraphSeeds([], [], 10);
    expect(seeds).toEqual([]);
    expect(scores.size).toBe(0);
  });
});
