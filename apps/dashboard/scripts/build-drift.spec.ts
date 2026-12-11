import { describe, expect, test } from "bun:test";
import { driftVerdict } from "./build-drift";

describe("driftVerdict", () => {
  test.each([
    ["same stamp as boot", 1, 1, 1, "unchanged"],
    ["entry missing mid-build", 1, 1, null, "settling"],
    ["new stamp seen once", 1, 1, 2, "settling"],
    ["new stamp still moving", 1, 2, 3, "settling"],
    ["new stamp stable across polls", 1, 2, 2, "rebuilt"],
    ["rebuilt back to boot stamp", 1, 2, 1, "unchanged"],
    ["entry appears after boot without one", null, 5, 5, "rebuilt"],
  ] as const)("%s", (_, boot, previous, current, expected) => {
    expect(driftVerdict(boot, previous, current)).toBe(expected);
  });
});
