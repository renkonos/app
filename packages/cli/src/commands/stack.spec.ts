import { describe, expect, test } from "bun:test";
import { dashboardUrl, installArgs, updateArgs } from "./stack.ts";

const SERVICE = ["bun", "run", "scripts/service.ts"];

describe("installArgs", () => {
  test.each([
    [{ action: "apply", services: [] }, ["install"]],
    [
      { action: "apply", services: [], noBuild: true },
      ["install", "--no-build"],
    ],
    [{ action: "remove", services: ["mcp"] }, ["uninstall"]],
    [{ action: "restart", services: ["mcp"] }, ["restart", "mcp"]],
    [{ action: "stop", services: [], noBuild: true }, ["stop"]],
  ] as const)("%o", (opts, tail) => {
    expect(installArgs(opts)).toEqual([...SERVICE, ...tail]);
  });
});

describe("updateArgs", () => {
  test.each([
    [{}, ["update"]],
    [{ check: true }, ["update", "--dry-run"]],
    [{ noPull: true }, ["sync"]],
    [{ noPull: true, check: true }, ["sync", "--dry-run"]],
  ] as const)("%o", (opts, tail) => {
    expect(updateArgs(opts)).toEqual([...SERVICE, ...tail]);
  });
});

describe("dashboardUrl", () => {
  test.each([
    [undefined, "http://localhost:4860"],
    ["", "http://localhost:4860"],
    ["renkonos.lan", "https://renkonos.lan"],
    [" renkonos.lan , other.lan", "https://renkonos.lan"],
  ])("%p", (hosts, url) => {
    expect(dashboardUrl(hosts)).toBe(url);
  });
});
