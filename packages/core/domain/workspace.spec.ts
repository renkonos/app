import { describe, expect, test } from "bun:test";
import {
  DEFAULT_WORKSPACE_TIMEZONE,
  isWorkspaceTimezoneShape,
  WorkspaceSchema,
  WorkspaceTimezoneSchema,
  WorkspaceUpdateInputSchema,
} from "./workspace";

describe("WorkspaceTimezoneSchema", () => {
  test("accepts IANA zone names", () => {
    for (const zone of [
      "UTC",
      "Pacific/Auckland",
      "Etc/GMT+5",
      "Asia/Ho_Chi_Minh",
    ]) {
      expect(WorkspaceTimezoneSchema.parse(zone)).toBe(zone);
    }
  });

  /**
   * The stored value reaches the artifact bucketing expression as SQL text
   * rather than as a bound parameter, so anything that could close the quote
   * or smuggle a statement has to die at the schema.
   */
  test("rejects anything that isn't shaped like a zone name", () => {
    for (const bad of [
      "",
      "UTC'; DROP TABLE artifacts; --",
      "Pacific/Auckland'",
      "Pacific Auckland",
      "../etc/passwd",
      "/Pacific/Auckland",
      "a".repeat(65),
    ]) {
      expect(WorkspaceTimezoneSchema.safeParse(bad).success).toBe(false);
      expect(isWorkspaceTimezoneShape(bad)).toBe(false);
    }
  });
});

describe("WorkspaceSchema", () => {
  const base = {
    id: "00000000-0000-4000-8000-0000000000aa",
    name: "Memory",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
  };

  test("defaults the timezone so pre-timezone rows still parse", () => {
    expect(WorkspaceSchema.parse(base).timezone).toBe(
      DEFAULT_WORKSPACE_TIMEZONE,
    );
  });

  test("keeps an explicit zone", () => {
    expect(
      WorkspaceSchema.parse({ ...base, timezone: "Pacific/Auckland" }).timezone,
    ).toBe("Pacific/Auckland");
  });
});

describe("WorkspaceUpdateInputSchema", () => {
  const workspaceId = "00000000-0000-4000-8000-0000000000aa";

  test("null means reset to the default rather than an empty column", () => {
    const parsed = WorkspaceUpdateInputSchema.parse({
      workspaceId,
      timezone: null,
    });
    expect(parsed.timezone).toBeNull();
  });

  test("rejects a malformed zone before it reaches the repository", () => {
    expect(
      WorkspaceUpdateInputSchema.safeParse({
        workspaceId,
        timezone: "not a zone",
      }).success,
    ).toBe(false);
  });
});
