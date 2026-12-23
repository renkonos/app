import { describe, expect, test } from "bun:test";
import { brokenRules } from "./check-commit-msg";

const LONG = "word ".repeat(30);

const blocks = (message: string): boolean =>
  brokenRules(message).some((rule) => !rule.warnOnly);

describe("brokenRules", () => {
  test.each([
    "feat: add artifact search",
    "fix(mcp)!: drop the old transport\n\nBREAKING CHANGE: clients must update",
    "chore(main): release 0.5.0",
    "fix(web): wait for it...",
    "fix: 3D view",
    `docs: link\n\nhttps://example.com/${"x".repeat(120)}`,
    `feat: x\n\n# ${LONG}`,
    `feat: x\n# ------------------------ >8 ------------------------\n${LONG}`,
    "Merge branch 'main' into feat/x",
    'Revert "feat: add artifact search"',
    "fixup! feat: add artifact search",
  ])("accepts %j", (message) => {
    expect(blocks(message)).toBe(false);
  });

  test.each([
    ["add artifact search", "type(scope)"],
    ["feat:missing space", "type(scope)"],
    ["(ui): no type", "type(scope)"],
    ["feat: ", "type(scope)"],
    ["wip: something", "type must be one of"],
    ["Feat: something", "type must be one of"],
    ["feat: Add search", "upper-case"],
    ["feat: add search.", "full stop"],
    ["feat: add search ", "whitespace"],
    [`feat: ${LONG.trim()}`, "header must be 100"],
    [`feat: x\n\n${LONG}`, "body lines"],
  ])("blocks %j", (message, reason) => {
    expect(blocks(message)).toBe(true);
    expect(brokenRules(message).map((rule) => rule.message)).toContainEqual(
      expect.stringContaining(reason),
    );
  });

  test("a missing blank line before the body only warns", () => {
    expect(brokenRules("feat: x\nbody")).toHaveLength(1);
    expect(blocks("feat: x\nbody")).toBe(false);
  });
});
