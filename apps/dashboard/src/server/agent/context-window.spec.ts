import { describe, expect, it } from "bun:test";
import { errAsync, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import type { LlmModelRepository } from "@renkonos/storage";
import { resolveContextWindow } from "./context-window";
import type { AgentModelDescriptor } from "./model";

const descriptor: AgentModelDescriptor = {
  provider: "ollama",
  modelId: "gemma4:12b-qat",
  knownBadToolCalling: false,
};

const repoReturning = (contextLength: number | null): LlmModelRepository =>
  ({
    findByProviderAndModelId: () => okAsync({ contextLength }),
  }) as unknown as LlmModelRepository;

const settingsWith = (contextLength?: number) =>
  SettingsSchema.parse(
    contextLength === undefined ? {} : { agent: { contextLength } },
  );

describe("resolveContextWindow", () => {
  it("prefers the configured window over the catalog", async () => {
    const window = await resolveContextWindow(
      repoReturning(32_768),
      descriptor,
      settingsWith(8_192),
    );
    expect(window).toEqual({ tokens: 8_192, source: "configured" });
  });

  it("falls back to the catalog when nothing is configured", async () => {
    const window = await resolveContextWindow(
      repoReturning(32_768),
      descriptor,
      settingsWith(),
    );
    expect(window).toEqual({ tokens: 32_768, source: "catalog" });
  });

  it("reports unknown when neither source has a value", async () => {
    // The Ollama case: catalog rows carry no contextLength by design, because
    // the served window is a runtime setting, not a property of the tag.
    const window = await resolveContextWindow(
      repoReturning(null),
      descriptor,
      settingsWith(),
    );
    expect(window).toEqual({ tokens: null, source: "unknown" });
  });

  it("uses the configured window even with no descriptor at all", async () => {
    const window = await resolveContextWindow(
      repoReturning(null),
      undefined,
      settingsWith(4_096),
    );
    expect(window).toEqual({ tokens: 4_096, source: "configured" });
  });

  it("degrades to unknown rather than throwing when the repo fails", async () => {
    const failing = {
      findByProviderAndModelId: () => errAsync(new Error("db down")),
    } as unknown as LlmModelRepository;
    const window = await resolveContextWindow(
      failing,
      descriptor,
      settingsWith(),
    );
    expect(window).toEqual({ tokens: null, source: "unknown" });
  });
});
