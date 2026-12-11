import { expect, test } from "bun:test";
import {
  ACCOUNT_DICEBEAR_STYLE,
  getDicebearAvatarUrl,
  getUserAvatarUrl,
  getWorkspaceAvatarUrl,
  WORKSPACE_DICEBEAR_STYLE,
} from "./avatar";

test("account fallback uses avataaars-neutral", () => {
  expect(ACCOUNT_DICEBEAR_STYLE).toBe("avataaars-neutral");
  expect(getUserAvatarUrl({ email: "a@b.co" })).toContain(
    "/avataaars-neutral/svg?seed=",
  );
});

test("workspace fallback uses loops", () => {
  expect(WORKSPACE_DICEBEAR_STYLE).toBe("loops");
  expect(getWorkspaceAvatarUrl({ id: "ws-1" })).toContain("/loops/svg?seed=");
});

test("user image short-circuits DiceBear", () => {
  expect(getUserAvatarUrl({ image: "https://cdn.example/me.png" })).toBe(
    "https://cdn.example/me.png",
  );
});

test("getDicebearAvatarUrl encodes the seed", () => {
  expect(getDicebearAvatarUrl("  Foo Bar  ", "rings")).toBe(
    "https://api.dicebear.com/10.x/rings/svg?seed=foo%20bar",
  );
});

test("workspace prefers id over name for the seed", () => {
  const byId = getWorkspaceAvatarUrl({ id: "abc", name: "Research" });
  const byName = getWorkspaceAvatarUrl({ name: "Research" });
  expect(byId).toContain("seed=abc");
  expect(byName).toContain("seed=research");
});
