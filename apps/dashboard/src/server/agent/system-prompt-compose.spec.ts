import { describe, expect, test } from "bun:test";
import type { ArtifactReference } from "@renkonos/core";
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

  test("holds the base prompt, the types and the day date", () => {
    const out = composeAgentSystem({
      workspaceTypes: ["daily-journal"],
      references: [],
      now,
      basePrompt: "BASE",
    });
    expect(out).toContain("BASE");
    expect(out).toContain("daily-journal");
    expect(out).toContain(formatAgentDateContext(now));
    expect(out).not.toContain("artifactId");
  });

  test("references append after the stable prefix", () => {
    const stable = withDateContext("BASE", now);
    const out = composeAgentSystem({
      workspaceTypes: [],
      references: [ref("a1")],
      now,
      basePrompt: "BASE",
    });
    expect(out.startsWith(stable)).toBe(true);
    const note = formatReferenceNote([ref("a1")]);
    expect(note).not.toBeNull();
    if (note === null) return;
    expect(out).toContain(note);
    expect(out.indexOf("artifactId")).toBeGreaterThan(stable.length);
  });
});
