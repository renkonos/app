import { describe, expect, test } from "bun:test";
import {
  isCoplanarOnZ,
  pinFlatZ,
  UNFLATTEN_SPREAD,
  unflattenIfCoplanar,
} from "./layout-dimensions";

describe("layout-dimensions", () => {
  test("pinFlatZ zeros every z", () => {
    const nodes = [{ z: 12 }, { z: -3 }, {}];
    pinFlatZ(nodes);
    expect(nodes.every((n) => n.z === 0)).toBe(true);
  });

  test("isCoplanarOnZ treats missing/near-zero z as flat", () => {
    expect(isCoplanarOnZ([{ z: 0 }, {}, { z: 1e-4 }])).toBe(true);
    expect(isCoplanarOnZ([{ z: 0 }, { z: 2 }])).toBe(false);
  });

  test("unflattenIfCoplanar kicks only a coplanar cloud", () => {
    let i = 0;
    const seq = [0.25, 0.75, 0.1];
    const random = () => seq[i++] ?? 0.5;

    const flat = [{ z: 0 }, { z: 0 }, {}];
    expect(unflattenIfCoplanar(flat, random)).toBe(true);
    expect(flat[0].z).toBeCloseTo((0.25 - 0.5) * UNFLATTEN_SPREAD);
    expect(flat[1].z).toBeCloseTo((0.75 - 0.5) * UNFLATTEN_SPREAD);
    expect(flat[2].z).toBeCloseTo((0.1 - 0.5) * UNFLATTEN_SPREAD);

    const already3d = [{ z: -10 }, { z: 4 }];
    expect(unflattenIfCoplanar(already3d, random)).toBe(false);
    expect(already3d[0].z).toBe(-10);
    expect(already3d[1].z).toBe(4);
  });
});
