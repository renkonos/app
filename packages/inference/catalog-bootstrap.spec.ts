import { describe, expect, test } from "bun:test";
import { type LlmModel, LlmModelSchema, SettingsSchema } from "@renkonos/core";
import { planDefaultPicks, settingsPins } from "./catalog-bootstrap";

type RowExtra = Partial<Pick<LlmModel, "isDefault" | "toolCalling">>;

const row = (
  modelId: string,
  role: "embedding" | "completion",
  extra: RowExtra = {},
) =>
  LlmModelSchema.parse({
    provider: "openrouter",
    modelId,
    displayName: modelId,
    role,
    ...extra,
  });

const rows = [
  row("aion-labs/aion-2.0", "completion"),
  row("meta/muse-ember", "completion"),
  row("amazon/titan-embed-image-v1", "embedding"),
  row("baai/bge-m3", "embedding"),
];

describe("planDefaultPicks", () => {
  test("without pins, takes the first row per role", () => {
    expect(planDefaultPicks(rows)).toEqual([
      {
        provider: "openrouter",
        role: "completion",
        modelId: "aion-labs/aion-2.0",
      },
      {
        provider: "openrouter",
        role: "embedding",
        modelId: "amazon/titan-embed-image-v1",
      },
    ]);
  });

  test("promotes the models settings.json pins", () => {
    const settings = SettingsSchema.parse({
      inference: {
        provider: "openrouter",
        openrouter: {
          completionModel: "meta/muse-ember",
          embeddingModel: "baai/bge-m3",
        },
      },
    });
    expect(
      planDefaultPicks(rows, settingsPins(settings)).map((p) => p.modelId),
    ).toEqual(["meta/muse-ember", "baai/bge-m3"]);
  });

  test("ignores a pin the catalog lacks, and keeps existing defaults", () => {
    const pins = { openrouter: { embedding: "gone/model" } };
    const withDefault = [
      ...rows.slice(1),
      row("aion-labs/aion-2.0", "completion", { isDefault: true }),
    ];
    expect(planDefaultPicks(withDefault, pins)).toEqual([
      {
        provider: "openrouter",
        role: "embedding",
        modelId: "amazon/titan-embed-image-v1",
      },
    ]);
  });
});
