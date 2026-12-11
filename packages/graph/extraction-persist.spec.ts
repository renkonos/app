import { describe, expect, it } from "bun:test";
import type { Entity } from "@renkonos/core";
import {
  buildLenientEntityLookup,
  normalizeEntityName,
  normalizeRelationType,
  parseTemporalHint,
  resolveRelationEndpoint,
} from "./extraction-persist-internal";

describe("normalizeEntityName", () => {
  it("trims leading and trailing whitespace", () => {
    expect(normalizeEntityName(" Anthropic ")).toBe("Anthropic");
  });

  it("collapses internal whitespace runs to a single space", () => {
    expect(normalizeEntityName("Anthropic  Inc")).toBe("Anthropic Inc");
  });

  it("preserves case", () => {
    expect(normalizeEntityName(" anthropic ")).toBe("anthropic");
  });
});

describe("normalizeRelationType", () => {
  it("trims leading and trailing whitespace", () => {
    expect(normalizeRelationType(" WORKS_AT ")).toBe("works_at");
  });

  it("converts to lowercase", () => {
    expect(normalizeRelationType("WORKS_AT")).toBe("works_at");
  });

  it("converts spaces to underscores", () => {
    expect(normalizeRelationType("works at")).toBe("works_at");
  });

  it("converts hyphens to underscores", () => {
    expect(normalizeRelationType("works-at")).toBe("works_at");
  });

  it("handles mixed spaces and hyphens", () => {
    expect(normalizeRelationType("works - at")).toBe("works_at");
  });

  it("handles multiple consecutive spaces/hyphens", () => {
    expect(normalizeRelationType("works  --  at")).toBe("works_at");
  });
});

describe("parseTemporalHint", () => {
  it("parses a valid ISO timestamp", () => {
    const d = parseTemporalHint("2020-03-01T00:00:00.000Z");
    expect(d?.toISOString()).toBe("2020-03-01T00:00:00.000Z");
  });

  it("drops year-0 sentinel dates Postgres can't store", () => {
    expect(parseTemporalHint("0000-01-01T00:00:00.000Z")).toBeUndefined();
  });

  it("drops unparseable values", () => {
    expect(parseTemporalHint("not-a-date")).toBeUndefined();
  });
});

const entity = (name: string, id = name): Entity =>
  ({
    id,
    workspaceId: "p",
    name,
    type: "Organization",
    aliases: [],
    metadata: {},
  }) as Entity;

const mapOf = (...entities: Entity[]): Map<string, Entity> =>
  new Map(entities.map((e) => [e.name, e]));

describe("resolveRelationEndpoint", () => {
  it("resolves an exact name match", () => {
    const map = mapOf(entity("Anthropic"));
    const lenient = buildLenientEntityLookup(map);
    expect(resolveRelationEndpoint("Anthropic", map, lenient)?.id).toBe(
      "Anthropic",
    );
  });

  it("recovers a case/whitespace variant via the lenient fallback", () => {
    const map = mapOf(entity("Anthropic"));
    const lenient = buildLenientEntityLookup(map);
    expect(resolveRelationEndpoint("  anthropic ", map, lenient)?.id).toBe(
      "Anthropic",
    );
  });

  it("recovers a collapsed-internal-whitespace variant via the lenient fallback", () => {
    // Entity name has a stray double space; the relation endpoint uses the
    // single-space form — both normalize to the same lenient key.
    const map = mapOf(entity("Anthropic  Inc"));
    const lenient = buildLenientEntityLookup(map);
    expect(resolveRelationEndpoint("Anthropic Inc", map, lenient)?.id).toBe(
      "Anthropic  Inc",
    );
  });

  it("returns undefined for a name that matches nothing", () => {
    const map = mapOf(entity("Anthropic"));
    const lenient = buildLenientEntityLookup(map);
    expect(resolveRelationEndpoint("OpenAI", map, lenient)).toBeUndefined();
  });

  it("does not recover when the normalized form is ambiguous", () => {
    // Two distinct exact names collapse to the same lenient key, so the
    // fallback refuses to guess between them.
    const map = mapOf(entity("Acme", "1"), entity("ACME", "2"));
    const lenient = buildLenientEntityLookup(map);
    // An exact key still resolves...
    expect(resolveRelationEndpoint("Acme", map, lenient)?.id).toBe("1");
    // ...but a third variant cannot fall back to either.
    expect(resolveRelationEndpoint(" acme ", map, lenient)).toBeUndefined();
  });
});
