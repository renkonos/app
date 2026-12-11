import { describe, expect, it } from "bun:test";
import {
  classifyVramResidency,
  OllamaPsSchema,
  vramPercent,
} from "./ollama-vram";

const loaded = (name: string, size: number, sizeVram?: number) => ({
  models: [
    { name, size, ...(sizeVram === undefined ? {} : { size_vram: sizeVram }) },
  ],
});

describe("classifyVramResidency", () => {
  it("reports idle when nothing is loaded, which is not a failure", () => {
    expect(classifyVramResidency({ models: [] })).toEqual({ kind: "idle" });
  });

  it("reports gpu for a fully VRAM-resident model", () => {
    expect(
      classifyVramResidency(loaded("bge-m3:latest", 1_000, 1_000)),
    ).toEqual({ kind: "gpu", model: "bge-m3:latest", fraction: 1 });
  });

  it("reports cpu when size_vram is absent — the silent fallback's signature", () => {
    expect(classifyVramResidency(loaded("qwen3:4b", 4_000))).toEqual({
      kind: "cpu",
      model: "qwen3:4b",
      fraction: 0,
    });
  });

  it("reports cpu for a zero VRAM figure", () => {
    expect(classifyVramResidency(loaded("qwen3:4b", 4_000, 0)).kind).toBe(
      "cpu",
    );
  });

  it("treats a partial offload above the threshold as gpu, since it still runs there", () => {
    expect(classifyVramResidency(loaded("big", 1_000, 800)).kind).toBe("gpu");
  });

  it("treats a mostly-RAM model as cpu", () => {
    expect(classifyVramResidency(loaded("big", 1_000, 200)).kind).toBe("cpu");
  });

  it("is decided by the least-resident model when several are loaded", () => {
    const result = classifyVramResidency({
      models: [
        { name: "resident", size: 1_000, size_vram: 1_000 },
        { name: "on-cpu", size: 2_000, size_vram: 0 },
      ],
    });
    expect(result).toEqual({ kind: "cpu", model: "on-cpu", fraction: 0 });
  });

  it("does not divide by a zero size", () => {
    expect(classifyVramResidency(loaded("weird", 0, 0)).kind).toBe("cpu");
  });
});

describe("OllamaPsSchema", () => {
  it("accepts a real /api/ps payload", () => {
    const parsed = OllamaPsSchema.safeParse({
      models: [{ name: "bge-m3:latest", size: 1233, size_vram: 1233 }],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects a payload missing models, so a shape change fails loudly", () => {
    expect(OllamaPsSchema.safeParse({}).success).toBe(false);
  });
});

describe("vramPercent", () => {
  it("renders whole percents for a message", () => {
    expect(vramPercent(1)).toBe("100");
    expect(vramPercent(0)).toBe("0");
    expect(vramPercent(0.876)).toBe("88");
  });
});
