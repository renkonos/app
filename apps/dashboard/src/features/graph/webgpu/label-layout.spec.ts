import { describe, expect, it } from "bun:test";
import { computeLabelLayout, type LabelCandidate } from "./label-layout";

const viewport = { width: 800, height: 600 };

const candidate = (over: Partial<LabelCandidate>): LabelCandidate => ({
  id: "n1",
  name: "Node",
  color: "var(--chart-1)",
  sx: 400,
  sy: 300,
  projRadius: 10,
  emphasized: false,
  ...over,
});

describe("computeLabelLayout", () => {
  it("culls candidates outside the viewport margin", () => {
    const out = computeLabelLayout(
      [
        candidate({ id: "off-left", sx: -50 }),
        candidate({ id: "off-bottom", sy: 700 }),
        candidate({ id: "in", sx: 10, sy: 10 }),
      ],
      viewport,
    );
    expect(out.map((p) => p.id)).toEqual(["in"]);
  });

  it("keeps off-screen slack within the margin", () => {
    const out = computeLabelLayout(
      [candidate({ id: "edge", sx: -30 })],
      viewport,
      { margin: 40 },
    );
    expect(out).toHaveLength(1);
  });

  it("drops small nodes unless emphasized", () => {
    const out = computeLabelLayout(
      [
        candidate({ id: "small", projRadius: 2 }),
        candidate({ id: "small-emphasized", projRadius: 2, emphasized: true }),
      ],
      viewport,
      { minProjRadius: 5 },
    );
    expect(out.map((p) => p.id)).toEqual(["small-emphasized"]);
  });

  it("caps at maxLabels with emphasized candidates surviving first", () => {
    const crowd = Array.from({ length: 10 }, (_, i) =>
      candidate({ id: `big-${i}`, projRadius: 20 - i }),
    );
    const out = computeLabelLayout(
      [...crowd, candidate({ id: "vip", projRadius: 1, emphasized: true })],
      viewport,
      { maxLabels: 3 },
    );
    expect(out).toHaveLength(3);
    expect(out[0]?.id).toBe("vip");
    expect(out[1]?.id).toBe("big-0");
  });

  it("gives emphasized labels full opacity and fades small ones", () => {
    const placements = computeLabelLayout(
      [
        candidate({ id: "vip", projRadius: 1, emphasized: true }),
        candidate({ id: "small", projRadius: 5 }),
        candidate({ id: "large", projRadius: 30 }),
      ],
      viewport,
      { minProjRadius: 5 },
    );
    const byId = new Map(placements.map((p) => [p.id, p]));
    expect(byId.get("vip")?.opacity).toBe(1);
    expect(byId.get("small")?.opacity).toBeCloseTo(0.35);
    expect(byId.get("large")?.opacity).toBe(1);
  });

  it("clamps font size into the 10–14px band", () => {
    const placements = computeLabelLayout(
      [
        candidate({ id: "tiny", projRadius: 5 }),
        candidate({ id: "huge", projRadius: 100 }),
      ],
      viewport,
    );
    const byId = new Map(placements.map((p) => [p.id, p]));
    expect(byId.get("tiny")?.fontSize).toBeGreaterThanOrEqual(10);
    expect(byId.get("huge")?.fontSize).toBe(14);
  });
});
