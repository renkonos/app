import { expect, test } from "bun:test";
import { VERSION } from "./index";

test("Ingestion package is initialized", () => {
  expect(VERSION).toBe("0.1.0");
});
