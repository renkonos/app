import { describe, expect, test } from "bun:test";
import { PodcastLengthPresetSchema } from "@renkonos/core";
import { TURN_COUNTS, turnCountFor } from "./length-preset";

describe("length presets", () => {
  test("every preset maps to a turn count", () => {
    for (const preset of PodcastLengthPresetSchema.options) {
      expect(turnCountFor(preset)).toBeGreaterThan(0);
    }
  });

  test("turn counts increase with length", () => {
    expect(TURN_COUNTS.shorter).toBeLessThan(TURN_COUNTS.default);
    expect(TURN_COUNTS.default).toBeLessThan(TURN_COUNTS.longer);
  });

  test("the shortest preset still clears the script schema's 4-turn floor", () => {
    // `podcastScriptSchema` rejects fewer than 4 turns; a preset that asked
    // for 4 would make every rounding-down response a hard failure.
    expect(TURN_COUNTS.shorter).toBeGreaterThan(4);
  });
});
