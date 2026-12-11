import { describe, expect, test } from "bun:test";
import { createTypeColorScale, FALLBACK_TYPE_COLOR } from "./get-node-color";

describe("createTypeColorScale", () => {
  test("assigns the top-ranked types the distinct chart tokens in order", () => {
    const scale = createTypeColorScale(["Person", "Tool", "Concept"]);
    expect(scale("Person")).toBe("var(--chart-1)");
    expect(scale("Tool")).toBe("var(--chart-2)");
    expect(scale("Concept")).toBe("var(--chart-3)");
  });

  test("never assigns the same swatch to two ranked types", () => {
    const types = ["A", "B", "C", "D", "E", "F", "G", "H"];
    const scale = createTypeColorScale(types);
    const colors = types.map(scale);
    expect(new Set(colors).size).toBe(types.length);
  });

  test("long-tail types past the palette share the muted fallback", () => {
    const types = Array.from({ length: 12 }, (_, i) => `Type${i}`);
    const scale = createTypeColorScale(types);
    expect(scale("Type9")).toBe(FALLBACK_TYPE_COLOR);
    expect(scale("Type11")).toBe(FALLBACK_TYPE_COLOR);
  });

  test("unranked types resolve to the fallback instead of throwing", () => {
    const scale = createTypeColorScale(["Person"]);
    expect(scale("NeverSeen")).toBe(FALLBACK_TYPE_COLOR);
  });
});
