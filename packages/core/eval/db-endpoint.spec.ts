import { describe, expect, test } from "bun:test";
import {
  formatDbEndpoint,
  isLocalDbHost,
  parseDbEndpoint,
  targetEnvAlignmentWarnings,
} from "./db-endpoint";

describe("parseDbEndpoint", () => {
  test("parses a compose-style local URL", () => {
    const ep = parseDbEndpoint(
      "postgres://postgres:postgres@localhost:5433/postgres",
    );
    expect(ep).toEqual({
      host: "localhost",
      port: 5433,
      database: "postgres",
      local: true,
    });
  });

  test("defaults port to 5432 and marks remote hosts non-local", () => {
    const ep = parseDbEndpoint(
      "postgresql://user:secret@db.example.com/renkonos",
    );
    expect(ep).toEqual({
      host: "db.example.com",
      port: 5432,
      database: "renkonos",
      local: false,
    });
  });

  test("returns null for garbage", () => {
    expect(parseDbEndpoint("not-a-url")).toBeNull();
    expect(parseDbEndpoint("")).toBeNull();
  });
});

describe("isLocalDbHost", () => {
  test("treats loopback and compose service hosts as local", () => {
    expect(isLocalDbHost("localhost", 5433)).toBe(true);
    expect(isLocalDbHost("postgres", 5433)).toBe(true);
    expect(isLocalDbHost("db.example.com", 5432)).toBe(false);
  });
});

describe("targetEnvAlignmentWarnings", () => {
  const local = {
    host: "localhost",
    port: 5433,
    database: "postgres",
    local: true,
  };
  const remote = {
    host: "db.example.com",
    port: 5432,
    database: "renkonos",
    local: false,
  };

  test("flags prod label on a local URL", () => {
    const warnings = targetEnvAlignmentWarnings("prod", local);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("targetEnv=prod");
    expect(warnings[0]).toContain(formatDbEndpoint(local));
  });

  test("flags dev label on a remote URL", () => {
    const warnings = targetEnvAlignmentWarnings("dev", remote);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("targetEnv=dev");
  });

  test("silent when label and host shape agree", () => {
    expect(targetEnvAlignmentWarnings("dev", local)).toEqual([]);
    expect(targetEnvAlignmentWarnings("prod", remote)).toEqual([]);
  });
});
