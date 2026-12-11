import { describe, expect, test } from "bun:test";
import type { Workspace } from "@renkonos/core";
import {
  emptyWorkspaceFormValues,
  formValuesToCreateInput,
  formValuesToUpdateInput,
  workspaceToFormValues,
} from "./form-schema";

const baseWorkspace: Workspace = {
  id: "00000000-0000-4000-8000-0000000000aa",
  name: "Memory",
  description: "Things to remember",
  iconType: "emoji",
  iconValue: "🧠",
  themeId: "dracula",
  embeddingProvider: "ollama",
  embeddingModel: "embeddinggemma:300m",
  timezone: "Pacific/Auckland",
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-02"),
};

describe("workspaceToFormValues", () => {
  test("maps a full workspace into form values", () => {
    expect(workspaceToFormValues(baseWorkspace)).toEqual({
      name: "Memory",
      description: "Things to remember",
      iconType: "emoji",
      iconValue: "🧠",
      themeId: "dracula",
      embeddingProvider: "ollama",
      embeddingModel: "embeddinggemma:300m",
      timezone: "Pacific/Auckland",
    });
  });

  test("collapses image icons to none (no inline uploader)", () => {
    const values = workspaceToFormValues({
      ...baseWorkspace,
      iconType: "image",
      iconValue: "workspaces/x/icon.png",
    });
    expect(values.iconType).toBe("none");
    expect(values.iconValue).toBe("");
  });

  test("uses empty strings for absent optionals", () => {
    const values = workspaceToFormValues({
      ...baseWorkspace,
      description: undefined,
      iconType: undefined,
      iconValue: undefined,
      themeId: undefined,
      embeddingProvider: undefined,
      embeddingModel: undefined,
      timezone: "UTC",
    });
    expect(values).toEqual({
      name: "Memory",
      description: "",
      iconType: "none",
      iconValue: "",
      themeId: "",
      embeddingProvider: undefined,
      embeddingModel: "",
      // UTC is the default, so it reads back as the empty "no choice" state.
      timezone: "",
    });
  });
});

describe("formValuesToCreateInput", () => {
  test("trims and drops empty strings to undefined", () => {
    expect(
      formValuesToCreateInput({
        ...emptyWorkspaceFormValues,
        name: "  Inbox  ",
        description: "   ",
        themeId: "",
      }),
    ).toEqual({
      name: "Inbox",
      description: undefined,
      icon: undefined,
      themeId: undefined,
      embeddingProvider: undefined,
      embeddingModel: undefined,
      timezone: undefined,
    });
  });

  test("assembles the icon discriminated union when set", () => {
    expect(
      formValuesToCreateInput({
        ...emptyWorkspaceFormValues,
        name: "Brain",
        iconType: "lucide",
        iconValue: "book-open",
      }).icon,
    ).toEqual({ type: "lucide", value: "book-open" });
  });

  test("drops the icon when type is set but value is blank", () => {
    expect(
      formValuesToCreateInput({
        ...emptyWorkspaceFormValues,
        name: "Brain",
        iconType: "emoji",
        iconValue: "   ",
      }).icon,
    ).toBeUndefined();
  });
});

describe("formValuesToUpdateInput", () => {
  test("emits null for fields that are blanked out", () => {
    const update = formValuesToUpdateInput("ws-1", {
      ...emptyWorkspaceFormValues,
      name: "Renamed",
    });
    expect(update).toEqual({
      workspaceId: "ws-1",
      name: "Renamed",
      description: null,
      icon: null,
      themeId: null,
      embeddingProvider: null,
      embeddingModel: null,
      timezone: null,
    });
  });

  test("round-trips a populated workspace", () => {
    const update = formValuesToUpdateInput(
      baseWorkspace.id,
      workspaceToFormValues(baseWorkspace),
    );
    expect(update).toEqual({
      workspaceId: baseWorkspace.id,
      name: "Memory",
      description: "Things to remember",
      icon: { type: "emoji", value: "🧠" },
      themeId: "dracula",
      embeddingProvider: "ollama",
      embeddingModel: "embeddinggemma:300m",
      timezone: "Pacific/Auckland",
    });
  });
});
