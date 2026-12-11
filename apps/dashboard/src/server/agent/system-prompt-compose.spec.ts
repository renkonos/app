import { describe, expect, test } from "bun:test";
import type { ArtifactReference } from "@renkonos/core";
import type { SystemModelMessage } from "ai";
import {
  composeAgentSystem,
  formatAgentDateContext,
  formatReferenceNote,
  withDateContext,
} from "./system-prompt-compose";

const ref = (id: string): ArtifactReference => ({
  artifactId: id,
  title: `Title ${id}`,
});

const isSystemArray = (
  value: string | SystemModelMessage[],
): value is SystemModelMessage[] => Array.isArray(value);

describe("formatAgentDateContext", () => {
  test("same UTC day yields identical string", () => {
    const a = formatAgentDateContext(new Date("2026-08-04T01:00:00.000Z"));
    const b = formatAgentDateContext(new Date("2026-08-04T23:59:59.999Z"));
    expect(a).toBe(b);
    expect(a).toContain("2026-08-04");
    expect(a).toContain("Tuesday");
    expect(a).not.toContain("T01:00");
  });

  test("next UTC day yields a different string", () => {
    const a = formatAgentDateContext(new Date("2026-08-04T12:00:00.000Z"));
    const b = formatAgentDateContext(new Date("2026-08-05T00:00:00.000Z"));
    expect(a).not.toBe(b);
    expect(b).toContain("2026-08-05");
  });

  test("anchors on the workspace's local day, not the UTC one", () => {
    // 00:30 on the 5th in Auckland (NZST, UTC+12) is still the 4th in UTC.
    const at = new Date("2026-08-04T12:30:00.000Z");
    const nz = formatAgentDateContext(at, "Pacific/Auckland");
    expect(nz).toContain("2026-08-05");
    expect(nz).toContain("Wednesday");
    expect(nz).toContain("Pacific/Auckland");
    expect(formatAgentDateContext(at)).toContain("2026-08-04");

    // Still day-granular in the new frame, so the cached prefix survives.
    const laterSameNzDay = new Date("2026-08-05T11:00:00.000Z");
    expect(formatAgentDateContext(laterSameNzDay, "Pacific/Auckland")).toBe(nz);
  });

  test("an unknown zone falls back to UTC rather than throwing", () => {
    const out = formatAgentDateContext(
      new Date("2026-08-04T12:00:00.000Z"),
      "Mars/Olympus_Mons",
    );
    expect(out).toContain("UTC");
    expect(out).toContain("2026-08-04");
  });
});

describe("composeAgentSystem", () => {
  const now = new Date("2026-08-04T15:30:00.000Z");

  test("ollama returns a plain string with day date, no cache opts", () => {
    const out = composeAgentSystem({
      provider: "ollama",
      workspaceTypes: ["daily-journal"],
      references: [],
      now,
      basePrompt: "BASE",
    });
    expect(typeof out).toBe("string");
    expect(out as string).toContain("BASE");
    expect(out as string).toContain("daily-journal");
    expect(out as string).toContain(formatAgentDateContext(now));
    expect(out as string).not.toContain("artifactId");
  });

  test("references append after the stable prefix for ollama", () => {
    const stable = withDateContext("BASE", now);
    const out = composeAgentSystem({
      provider: "ollama",
      workspaceTypes: [],
      references: [ref("a1")],
      now,
      basePrompt: "BASE",
    });
    expect(typeof out).toBe("string");
    const text = out as string;
    expect(text.startsWith(stable)).toBe(true);
    const note = formatReferenceNote([ref("a1")]);
    expect(note).not.toBeNull();
    if (note === null) return;
    expect(text).toContain(note);
    expect(text.indexOf("artifactId")).toBeGreaterThan(stable.length);
  });

  test("openrouter: stable message carries cacheControl; refs are a second message", () => {
    const out = composeAgentSystem({
      provider: "openrouter",
      workspaceTypes: ["note"],
      references: [ref("a1")],
      now,
      basePrompt: "BASE",
    });
    expect(isSystemArray(out)).toBe(true);
    if (!isSystemArray(out)) return;
    expect(out).toHaveLength(2);
    expect(out[0]?.content).toContain("BASE");
    expect(out[0]?.content).toContain("note");
    expect(out[0]?.content).toContain(formatAgentDateContext(now));
    expect(out[0]?.content).not.toContain("artifactId");
    expect(out[0]?.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
    expect(out[1]?.content).toContain("artifactId: a1");
    expect(out[1]?.providerOptions).toBeUndefined();
  });

  test("openrouter without refs is a single cached system message", () => {
    const out = composeAgentSystem({
      provider: "openrouter",
      workspaceTypes: [],
      references: [],
      now,
      basePrompt: "BASE",
    });
    expect(isSystemArray(out)).toBe(true);
    if (!isSystemArray(out)) return;
    expect(out).toHaveLength(1);
    expect(out[0]?.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });
});
