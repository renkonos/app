import { describe, expect, it } from "bun:test";
import { parseChartFence } from "./chart-fence";
import type { ChartSpec } from "./data-chart";

const spec: ChartSpec = {
  type: "line",
  title: "Artifacts per month",
  data: [
    { label: "2026-01", value: 12 },
    { label: "2026-02", value: 31 },
  ],
};

describe("chart fence", () => {
  it("parses a full spec", () => {
    expect(parseChartFence(JSON.stringify(spec))).toEqual(spec);
  });

  it("defaults the type to bar", () => {
    const { type: _omitted, ...rest } = spec;
    expect(parseChartFence(JSON.stringify(rest))?.type).toBe("bar");
  });

  it("coerces numeric labels", () => {
    const parsed = parseChartFence(
      JSON.stringify({
        data: [
          { label: 2025, value: 4 },
          { label: 2026, value: 9 },
        ],
      }),
    );
    expect(parsed?.data[0]?.label).toBe("2025");
  });

  it("declines a half-streamed fence so it stays a code block", () => {
    // Every intermediate streaming state is truncated JSON; it becomes a
    // chart on the update that closes the object, with no error in between.
    expect(parseChartFence('{"type":"bar","data":[{"label":"a"')).toBeNull();
    expect(parseChartFence("")).toBeNull();
  });

  it("declines out-of-range point counts", () => {
    expect(
      parseChartFence(JSON.stringify({ data: [{ label: "a", value: 1 }] })),
    ).toBeNull();
    const long = Array.from({ length: 25 }, (_, i) => ({
      label: `l${i}`,
      value: i,
    }));
    expect(parseChartFence(JSON.stringify({ data: long }))).toBeNull();
  });

  it("declines an unsupported chart type and non-numeric values", () => {
    expect(
      parseChartFence(JSON.stringify({ ...spec, type: "pie" })),
    ).toBeNull();
    expect(
      parseChartFence(
        JSON.stringify({
          data: [
            { label: "a", value: "12" },
            { label: "b", value: 3 },
          ],
        }),
      ),
    ).toBeNull();
  });
});
