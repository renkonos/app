import { expect, it } from "bun:test";
import { z } from "zod";
import { randomUuid } from "./random-uuid";

it("makes distinct v4 UUIDs", () => {
  const ids = Array.from({ length: 50 }, randomUuid);
  expect(ids.every((id) => z.uuidv4().safeParse(id).success)).toBe(true);
  expect(new Set(ids).size).toBe(50);
});
