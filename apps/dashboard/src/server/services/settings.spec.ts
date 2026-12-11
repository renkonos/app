import { describe, expect, it } from "bun:test";
import { SettingsSchema } from "@renkonos/core";
import { redactSidecarSecrets } from "./settings";

const withSecrets = SettingsSchema.parse({
  reranker: { url: "http://reranker:80", token: "rerank-secret" },
  resolution: { sidecar: { url: "http://splink:80", token: "splink-secret" } },
  inference: {
    provider: "ollama",
    extraction: {
      provider: "ollama",
      model: "gliner",
      sidecar: { url: "http://extract:80", token: "extract-secret" },
    },
  },
  voice: {
    tts: {
      sidecar: { url: "http://tts:80", token: "tts-secret", voice: "alba" },
    },
    stt: {
      sidecar: { url: "http://stt:80", token: "stt-secret" },
    },
  },
});

describe("redactSidecarSecrets", () => {
  const redacted = redactSidecarSecrets(withSecrets);

  it("strips every sidecar token from the client payload", () => {
    expect(JSON.stringify(redacted)).not.toContain("secret");
  });

  it("drops the fully-secret reranker and resolution blocks", () => {
    expect(redacted.reranker).toBeUndefined();
    expect(redacted.resolution).toBeUndefined();
  });

  it("keeps editable inference fields while dropping the extraction sidecar", () => {
    expect(redacted.inference.extraction?.model).toBe("gliner");
    expect(redacted.inference.extraction?.sidecar).toBeUndefined();
  });

  it("drops the tts and stt sidecars", () => {
    expect(redacted.voice?.tts?.sidecar).toBeUndefined();
    expect(redacted.voice?.stt?.sidecar).toBeUndefined();
  });

  it("leaves a secret-free settings object untouched in shape", () => {
    const clean = SettingsSchema.parse({ inference: { provider: "ollama" } });
    expect(redactSidecarSecrets(clean)).toEqual(clean);
  });
});
