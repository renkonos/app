import { describe, expect, test } from "bun:test";
import {
  clampRelationWeight,
  isRelationCurrentlyValid,
  isRelationValidAt,
  planRelationSupersessions,
  RELATION_WEIGHT,
  RelationSchema,
  type SupersedableRelation,
} from "./graph";

describe("clampRelationWeight", () => {
  test("passes through an in-range weight", () => {
    expect(clampRelationWeight(RELATION_WEIGHT.BASELINE)).toBe(
      RELATION_WEIGHT.BASELINE,
    );
  });

  test("caps above MAX", () => {
    expect(clampRelationWeight(RELATION_WEIGHT.MAX + 10)).toBe(
      RELATION_WEIGHT.MAX,
    );
  });

  test("floors below MIN", () => {
    expect(clampRelationWeight(RELATION_WEIGHT.MIN - 10)).toBe(
      RELATION_WEIGHT.MIN,
    );
  });
});

describe("RelationSchema weight default", () => {
  test("defaults to baseline when omitted", () => {
    const relation = RelationSchema.parse({
      id: crypto.randomUUID(),
      workspaceId: "ws",
      fromId: crypto.randomUUID(),
      toId: crypto.randomUUID(),
      type: "RELATES_TO",
    });
    expect(relation.weight).toBe(RELATION_WEIGHT.BASELINE);
  });
});

describe("isRelationValidAt", () => {
  const t = new Date("2020-01-01T00:00:00.000Z");
  const before = new Date("2019-06-01T00:00:00.000Z");
  const after = new Date("2020-06-01T00:00:00.000Z");

  test("no asOf ⇒ every relation passes (current state)", () => {
    expect(isRelationValidAt({ validFrom: t, validTo: t }, undefined)).toBe(
      true,
    );
  });

  test("open validTo counts as still valid", () => {
    expect(isRelationValidAt({ validFrom: before, validTo: null }, after)).toBe(
      true,
    );
  });

  test("validTo at or before asOf ⇒ expired", () => {
    expect(isRelationValidAt({ validFrom: null, validTo: t }, after)).toBe(
      false,
    );
    expect(isRelationValidAt({ validFrom: null, validTo: t }, t)).toBe(false);
  });

  test("validFrom after asOf ⇒ not yet valid", () => {
    expect(isRelationValidAt({ validFrom: after, validTo: null }, before)).toBe(
      false,
    );
  });

  test("asOf inside the window ⇒ valid", () => {
    expect(isRelationValidAt({ validFrom: before, validTo: after }, t)).toBe(
      true,
    );
  });

  test("a retracted relation fails at every asOf, including none", () => {
    const retracted = {
      validFrom: before,
      validTo: null,
      invalidatedAt: after,
    };
    expect(isRelationValidAt(retracted, undefined)).toBe(false);
    expect(isRelationValidAt(retracted, t)).toBe(false);
    expect(isRelationCurrentlyValid(retracted, t)).toBe(false);
  });

  test("a superseded relation stays visible inside its old window", () => {
    // Supersession closes valid_to and leaves invalidatedAt null, precisely so
    // "where did I live in 2019" still answers Berlin.
    const superseded = { validFrom: before, validTo: t, invalidatedAt: null };
    expect(isRelationValidAt(superseded, before)).toBe(true);
    expect(isRelationValidAt(superseded, after)).toBe(false);
    expect(isRelationCurrentlyValid(superseded, after)).toBe(false);
  });
});

describe("planRelationSupersessions", () => {
  const subject = crypto.randomUUID();
  const berlin = crypto.randomUUID();
  const lisbon = crypto.randomUUID();
  const oslo = crypto.randomUUID();
  const y2019 = new Date("2019-01-01T00:00:00.000Z");
  const y2021 = new Date("2021-01-01T00:00:00.000Z");
  const y2023 = new Date("2023-01-01T00:00:00.000Z");

  const edge = (
    id: string,
    toId: string,
    overrides: Partial<SupersedableRelation> = {},
  ): SupersedableRelation => ({
    id,
    fromId: subject,
    toId,
    type: "lives_in",
    validFrom: null,
    validTo: null,
    recordedAt: y2019,
    invalidatedAt: null,
    ...overrides,
  });

  test("closes the older assertion at the start of the newer one", () => {
    const closures = planRelationSupersessions([
      edge("a", berlin, { validFrom: y2019 }),
      edge("b", lisbon, { validFrom: y2021 }),
    ]);
    expect(closures).toEqual([
      { relationId: "a", validTo: y2021, supersededBy: "b" },
    ]);
  });

  test("chains three assertions into a non-overlapping timeline", () => {
    const closures = planRelationSupersessions([
      edge("c", oslo, { validFrom: y2023 }),
      edge("a", berlin, { validFrom: y2019 }),
      edge("b", lisbon, { validFrom: y2021 }),
    ]);
    expect(closures).toEqual([
      { relationId: "a", validTo: y2021, supersededBy: "b" },
      { relationId: "b", validTo: y2023, supersededBy: "c" },
    ]);
  });

  test("back-filling an older document closes the old edge, not the current one", () => {
    // The Lisbon edge was recorded first; the Berlin one arrives later but
    // asserts an earlier interval. Newest-write-wins would wrongly close
    // Lisbon.
    const closures = planRelationSupersessions([
      edge("b", lisbon, { validFrom: y2021, recordedAt: y2021 }),
      edge("a", berlin, { validFrom: y2019, recordedAt: y2023 }),
    ]);
    expect(closures).toEqual([
      { relationId: "a", validTo: y2021, supersededBy: "b" },
    ]);
  });

  test("falls back to record order when the extractor supplied no dates", () => {
    const closures = planRelationSupersessions([
      edge("a", berlin, { recordedAt: y2019 }),
      edge("b", lisbon, { recordedAt: y2021 }),
    ]);
    expect(closures).toEqual([
      { relationId: "a", validTo: y2021, supersededBy: "b" },
    ]);
  });

  test("leaves multi-valued predicates alone", () => {
    const closures = planRelationSupersessions([
      edge("a", berlin, { type: "mentions", validFrom: y2019 }),
      edge("b", lisbon, { type: "mentions", validFrom: y2021 }),
    ]);
    expect(closures).toEqual([]);
  });

  test("ignores already-closed and retracted assertions", () => {
    const closures = planRelationSupersessions([
      edge("a", berlin, { validFrom: y2019, validTo: y2021 }),
      edge("b", lisbon, { validFrom: y2021, invalidatedAt: y2023 }),
      edge("c", oslo, { validFrom: y2023 }),
    ]);
    expect(closures).toEqual([]);
  });

  test("re-asserting the same object is not a conflict", () => {
    const closures = planRelationSupersessions([
      edge("a", berlin, { validFrom: y2019 }),
      edge("b", berlin, { validFrom: y2021 }),
    ]);
    expect(closures).toEqual([]);
  });

  test("keeps different subjects independent", () => {
    const other = crypto.randomUUID();
    const closures = planRelationSupersessions([
      edge("a", berlin, { validFrom: y2019 }),
      edge("b", lisbon, { fromId: other, validFrom: y2021 }),
    ]);
    expect(closures).toEqual([]);
  });

  test("never closes an edge before it opened", () => {
    // Same effective time: one of the two must lose, and the loser gets a
    // zero-length interval rather than a negative one.
    const closures = planRelationSupersessions([
      edge("a", berlin, { validFrom: y2021 }),
      edge("b", lisbon, { validFrom: y2021 }),
    ]);
    expect(closures).toHaveLength(1);
    const [closure] = closures;
    expect(closure?.validTo).toEqual(y2021);
  });
});
