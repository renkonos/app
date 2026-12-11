import { expect, test } from "bun:test";
import { SEARCH_VERSION } from "./index";

test("Search package is initialized", () => {
  expect(SEARCH_VERSION).toBe("0.1.0");
});
