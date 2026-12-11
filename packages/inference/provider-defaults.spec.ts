import { expect, it } from "bun:test";
import { SettingsSchema } from "@renkonos/core";
import { resolveExtractionConcurrency } from "./provider-defaults";

it.each([
  ["claude-cli", undefined, 1],
  ["claude-cli", 3, 3],
  ["openrouter", undefined, undefined],
  ["openrouter", 8, 8],
] as const)(
  "%s with concurrency %p → %p",
  (provider, concurrency, expected) => {
    const settings = SettingsSchema.parse({
      inference: {
        completionProvider: provider,
        ...(concurrency === undefined ? {} : { extraction: { concurrency } }),
      },
    });
    expect(resolveExtractionConcurrency(settings)).toBe(expected);
  },
);
