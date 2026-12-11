import { describe, expect, it } from "bun:test";
import { errAsync, isOk, ok, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  InferenceProvider,
} from "@renkonos/inference";
import { ExtractionService } from "./extraction-service";
import {
  extractWithSidecar,
  mapSidecarToExtractionResult,
  type SidecarExtractionDeps,
} from "./extraction-sidecar";
import type {
  ExtractionSidecar,
  SidecarExtraction,
} from "./extraction-sidecar-client";

// LLM extraction result the fake provider emits, and a call counter so tests
// can assert whether the LLM fallback was invoked.
const LLM_JSON =
  '{"entities":[{"name":"Grace","type":"Person"}],"relations":[{"fromName":"Grace","toName":"COBOL","type":"developed","confidence":0.95}]}';

const fakeProvider = (
  content: string,
  onChat?: () => void,
): InferenceProvider => ({
  getDefaultEmbeddingModel: () => ok("test-embed"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([]),
  embedBatch: () => okAsync([]),
  complete: () => okAsync(""),
  chat: (_m: ChatMessage[], _o?: ChatOptions) => {
    onChat?.();
    return okAsync({ content } as ChatResponse);
  },
});

const stubSidecar = (
  payload: SidecarExtraction | Error,
): ExtractionSidecar => ({
  extract: () =>
    payload instanceof Error ? errAsync(payload) : okAsync(payload),
});

const deps = (
  sidecar: ExtractionSidecar,
  inference: InferenceProvider,
  threshold = 0.5,
): SidecarExtractionDeps => ({ sidecar, inference, threshold });

describe("mapSidecarToExtractionResult", () => {
  it("maps entities/relations and drops off-schema labels", () => {
    const mapped = mapSidecarToExtractionResult({
      entities: [
        { text: "Ada", label: "Person", score: 0.9, start: 0, end: 3 },
        { text: "Blue", label: "Color", score: 0.9, start: 0, end: 4 },
      ],
      relations: [{ from: "Ada", to: "Engine", label: "created", score: 0.8 }],
    });
    // "Color" is not in EntityTypeSchema → dropped.
    expect(mapped.entities.map((e) => e.name)).toEqual(["Ada"]);
    expect(mapped.entities[0]?.type).toBe("Person");
    // Relation score becomes confidence.
    expect(mapped.relations[0]?.confidence).toBe(0.8);
    expect(mapped.relations[0]?.type).toBe("created");
  });
});

describe("extractWithSidecar", () => {
  it("uses the sidecar alone when confident and complete (no LLM call)", async () => {
    let llmCalls = 0;
    const sidecar = stubSidecar({
      entities: [
        { text: "Ada", label: "Person", score: 0.9, start: 0, end: 3 },
      ],
      relations: [{ from: "Ada", to: "Engine", label: "created", score: 0.8 }],
    });
    const result = await extractWithSidecar(
      deps(
        sidecar,
        fakeProvider(LLM_JSON, () => llmCalls++),
      ),
      "doc",
    );
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.result.entities.map((e) => e.name)).toEqual(["Ada"]);
      expect(result.value.result.relations[0]?.type).toBe("created");
    }
    expect(llmCalls).toBe(0);
  });

  it("drops a below-threshold relation instead of falling back to the LLM", async () => {
    let llmCalls = 0;
    const sidecar = stubSidecar({
      entities: [
        { text: "Ada", label: "Person", score: 0.9, start: 0, end: 3 },
      ],
      // 0.4 < threshold 0.5 → dropped, but entities alone still fast-path.
      relations: [{ from: "Ada", to: "Engine", label: "created", score: 0.4 }],
    });
    const result = await extractWithSidecar(
      deps(
        sidecar,
        fakeProvider(LLM_JSON, () => llmCalls++),
      ),
      "doc",
    );
    expect(llmCalls).toBe(0);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.result.entities.map((e) => e.name)).toEqual(["Ada"]);
      expect(result.value.result.relations).toEqual([]);
    }
  });

  it("falls back to the LLM alone when the sidecar errors", async () => {
    let llmCalls = 0;
    const sidecar = stubSidecar(new Error("sidecar down"));
    const result = await extractWithSidecar(
      deps(
        sidecar,
        fakeProvider(LLM_JSON, () => llmCalls++),
      ),
      "doc",
    );
    expect(llmCalls).toBe(1);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.result.entities.map((e) => e.name)).toEqual([
        "Grace",
      ]);
    }
  });

  it("falls back to the LLM when the sidecar returns nothing", async () => {
    let llmCalls = 0;
    const sidecar = stubSidecar({ entities: [], relations: [] });
    const result = await extractWithSidecar(
      deps(
        sidecar,
        fakeProvider(LLM_JSON, () => llmCalls++),
      ),
      "doc",
    );
    expect(llmCalls).toBe(1);
    expect(isOk(result)).toBe(true);
  });
});

describe("ExtractionService sidecar wiring", () => {
  const settings = SettingsSchema.parse({});

  it("uses the LLM path unchanged when no sidecar is configured", async () => {
    let llmCalls = 0;
    const service = new ExtractionService(settings, {
      inference: fakeProvider(LLM_JSON, () => llmCalls++),
    });
    const result = await service.previewExtraction("doc");
    expect(llmCalls).toBe(1);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.entities.map((e) => e.name)).toEqual(["Grace"]);
    }
  });

  it("routes through an injected sidecar when present", async () => {
    let llmCalls = 0;
    const service = new ExtractionService(settings, {
      inference: fakeProvider(LLM_JSON, () => llmCalls++),
      sidecar: stubSidecar({
        entities: [
          { text: "Ada", label: "Person", score: 0.9, start: 0, end: 3 },
        ],
        relations: [
          { from: "Ada", to: "Engine", label: "created", score: 0.8 },
        ],
      }),
    });
    const result = await service.previewExtraction("doc");
    expect(llmCalls).toBe(0);
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.entities.map((e) => e.name)).toEqual(["Ada"]);
    }
  });
});

describe("ExtractionService default model", () => {
  const modelRecorder = (seen: (string | undefined)[]): InferenceProvider => ({
    ...fakeProvider(LLM_JSON),
    chat: (_m: ChatMessage[], o?: ChatOptions) => {
      seen.push(o?.model);
      return okAsync({ content: LLM_JSON } as ChatResponse);
    },
  });

  const withExtractionModel = (model: string) =>
    SettingsSchema.parse({ inference: { extraction: { model } } });

  it("falls back to inference.extraction.model when no model is passed", async () => {
    const seen: (string | undefined)[] = [];
    const service = new ExtractionService(withExtractionModel("extract-m"), {
      inference: modelRecorder(seen),
    });
    await service.previewExtraction("doc");
    expect(seen).toEqual(["extract-m"]);
  });

  it("prefers an explicit model over the configured default", async () => {
    const seen: (string | undefined)[] = [];
    const service = new ExtractionService(withExtractionModel("extract-m"), {
      inference: modelRecorder(seen),
    });
    await service.previewExtraction("doc", "explicit-m");
    expect(seen).toEqual(["explicit-m"]);
  });
});
