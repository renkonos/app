import { describe, expect, it } from "bun:test";
import type { StarterContext } from "../load-chat-data";
import { filterSlashCommands, slashCommands } from "./slash-commands";

const populated: StarterContext = {
  recentArtifact: { id: "a1", title: "Learn You a Haskell" },
  entityTypes: ["Person", "Project"],
  topEntity: { name: "Ada Lovelace", type: "Person" },
  artifactCount: 12,
};

const empty: StarterContext = {
  recentArtifact: null,
  entityTypes: [],
  topEntity: null,
  artifactCount: 0,
};

describe("composer slash commands", () => {
  it("offers workspace-derived templates alongside the actions", () => {
    const commands = slashCommands(populated);
    const templates = commands.filter((c) => c.kind === "template");

    expect(templates.some((t) => t.hint.includes("Ada Lovelace"))).toBe(true);
    expect(templates.some((t) => t.hint.includes("Learn You a Haskell"))).toBe(
      true,
    );
    expect(commands.filter((c) => c.kind === "action")).toHaveLength(2);
  });

  it("still offers the actions on an empty workspace", () => {
    // The onboarding starters differ, but /new-chat and /clear-input are
    // properties of the chat surface, not of what's in the workspace.
    const actions = slashCommands(empty).filter((c) => c.kind === "action");
    expect(actions.map((a) => a.kind === "action" && a.action)).toEqual([
      "new-chat",
      "clear-input",
    ]);
  });

  it("matches on the label", () => {
    const found = filterSlashCommands(populated, "new");
    expect(found.some((c) => c.label === "New chat")).toBe(true);
  });

  it("matches on the prompt text, not just the label", () => {
    // The label is a terse title ("Trace Ada Lovelace"); users type what they
    // want to ask, which only appears in the prompt.
    const found = filterSlashCommands(populated, "related to");
    expect(found).not.toHaveLength(0);
  });

  it("is case-insensitive and returns everything for a blank query", () => {
    expect(filterSlashCommands(populated, "NEW CHAT")).not.toHaveLength(0);
    expect(filterSlashCommands(populated, "   ")).toEqual(
      slashCommands(populated),
    );
  });

  it("returns nothing for a query that matches no command", () => {
    expect(filterSlashCommands(populated, "zzzznope")).toEqual([]);
  });
});
