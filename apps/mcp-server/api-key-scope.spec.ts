import { describe, expect, test } from "bun:test";
import { isToolAllowed } from "@renkonos/core";
import { apiKeyToolGate, runWithApiKeyScope } from "./api-key-scope";

describe("isToolAllowed", () => {
  test("no scope (stdio / legacy key) permits everything", () => {
    expect(isToolAllowed(undefined, "artifact_forget")).toBe(true);
  });

  test("a null allowlist is unrestricted", () => {
    const scope = { keyId: "k", name: "full", allowedTools: null };
    expect(isToolAllowed(scope, "artifact_forget")).toBe(true);
  });

  test("an empty allowlist permits nothing", () => {
    const scope = { keyId: "k", name: "parked", allowedTools: [] };
    expect(isToolAllowed(scope, "artifact_search")).toBe(false);
  });

  test("only listed tools pass", () => {
    const scope = {
      keyId: "k",
      name: "read-only",
      allowedTools: ["artifact_search", "memory_query"],
    };
    expect(isToolAllowed(scope, "memory_query")).toBe(true);
    expect(isToolAllowed(scope, "artifact_forget")).toBe(false);
  });
});

describe("apiKeyToolGate", () => {
  test("passes a tool inside the scope", () => {
    const blocked = runWithApiKeyScope(
      { keyId: "k", name: "read-only", allowedTools: ["artifact_search"] },
      () => apiKeyToolGate("artifact_search"),
    );
    expect(blocked).toBeNull();
  });

  test("blocks a tool outside the scope, naming the key", () => {
    const blocked = runWithApiKeyScope(
      { keyId: "k", name: "read-only", allowedTools: ["artifact_search"] },
      () => apiKeyToolGate("artifact_forget"),
    );

    expect(blocked?.isError).toBe(true);
    const [first] = blocked?.content ?? [];
    expect(first?.type === "text" && first.text).toContain("read-only");
  });

  test("outside any scoped request nothing is blocked", () => {
    expect(apiKeyToolGate("artifact_forget")).toBeNull();
  });

  test("the scope does not leak out of its request", async () => {
    await runWithApiKeyScope(
      { keyId: "k", name: "read-only", allowedTools: [] },
      async () => {
        expect(apiKeyToolGate("artifact_search")?.isError).toBe(true);
      },
    );
    expect(apiKeyToolGate("artifact_search")).toBeNull();
  });
});
