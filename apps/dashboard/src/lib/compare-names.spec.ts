import { expect, it } from "bun:test";
import { compareNames } from "./compare-names";

it("sorts names alphabetically without the collation data of the runtime", () => {
  // Czech sorts "ch" after "h", Swedish sorts "Ä" after "Z", and Bun and
  // Chrome sort the two Chinese names differently in every locale.
  const names = ["义务", "丹参", "Zebra", "city", "chart", "Ärende"];
  expect(names.sort(compareNames)).toEqual([
    "Ärende",
    "chart",
    "city",
    "Zebra",
    "丹参",
    "义务",
  ]);
});
