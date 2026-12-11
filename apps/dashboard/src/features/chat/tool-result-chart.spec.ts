import { describe, expect, it } from "bun:test";
import { parseChartable } from "./tool-result-chart";

const wrap = (result: unknown) => ({ result, truncated: false, durationMs: 1 });

describe("memory_query chart shape sniff", () => {
  it("accepts a { label, value } series", () => {
    const spec = parseChartable(
      wrap([
        { label: "note", value: 12 },
        { label: "book", value: 3 },
      ]),
    );
    expect(spec).toEqual({
      type: "bar",
      data: [
        { label: "note", value: 12 },
        { label: "book", value: 3 },
      ],
    });
  });

  it("accepts a plain numeric record", () => {
    const spec = parseChartable(wrap({ note: 12, book: 3 }));
    expect(spec?.data).toEqual([
      { label: "note", value: 12 },
      { label: "book", value: 3 },
    ]);
  });

  it("accepts a series nested under `series` or `data`", () => {
    const series = [
      { label: "a", value: 1 },
      { label: "b", value: 2 },
    ];
    expect(parseChartable(wrap({ series }))?.data).toHaveLength(2);
    expect(parseChartable(wrap({ data: series }))?.data).toHaveLength(2);
  });

  it("coerces a numeric label to a string", () => {
    const spec = parseChartable(
      wrap([
        { label: 2025, value: 4 },
        { label: 2026, value: 9 },
      ]),
    );
    expect(spec?.data[0]?.label).toBe("2025");
  });

  it("declines a single bar and an over-long series", () => {
    // One bar is decoration, not data; past the cap the labels collide and a
    // table serves better — both fall through to the JSON payload.
    expect(parseChartable(wrap([{ label: "only", value: 1 }]))).toBeNull();
    const long = Array.from({ length: 25 }, (_, i) => ({
      label: `l${i}`,
      value: i,
    }));
    expect(parseChartable(wrap(long))).toBeNull();
  });

  it("declines non-numeric and non-finite values", () => {
    expect(
      parseChartable(
        wrap([
          { label: "a", value: "12" },
          { label: "b", value: 3 },
        ]),
      ),
    ).toBeNull();
    expect(
      parseChartable(wrap({ a: Number.POSITIVE_INFINITY, b: 2 })),
    ).toBeNull();
  });

  it("declines prose, arrays of records, and a missing result", () => {
    expect(parseChartable(wrap("a summary paragraph"))).toBeNull();
    expect(
      parseChartable(wrap([{ id: "x", title: "An artifact" }])),
    ).toBeNull();
    expect(parseChartable({ truncated: false })).toBeNull();
    expect(parseChartable(null)).toBeNull();
  });
});

describe("memory_query returning a chart spec", () => {
  const data = [
    { label: "2026-01", value: 12 },
    { label: "2026-02", value: 31 },
  ];

  it("honours the type and title a script asked for", () => {
    expect(
      parseChartable(wrap({ type: "line", title: "Per month", data })),
    ).toEqual({ type: "line", title: "Per month", data });
  });

  it("defaults an explicit spec without a type to bars", () => {
    expect(parseChartable(wrap({ data }))?.type).toBe("bar");
  });

  it("falls back to the sniff when the spec is invalid", () => {
    // `type` is not one we render, but `data` is still a legal series, so the
    // nested-`data` sniff picks it up as a default bar rather than declining.
    const spec = parseChartable(wrap({ type: "pie", data }));
    expect(spec).toEqual({ type: "bar", data });
  });
});
