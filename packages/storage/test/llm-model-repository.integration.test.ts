import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { unwrapOk } from "@renkonos/core";
import { getSql } from "../index";
import { LlmModelRepository } from "../repositories/llm-model";
import { setupTestDatabase, teardownTestDatabase } from "../test-helpers";

async function clearLlmModels() {
  const sql = getSql();
  await sql`DELETE FROM llm_models`;
}

describe("LlmModelRepository", () => {
  const repo = new LlmModelRepository();

  beforeAll(async () => {
    await setupTestDatabase();
    await clearLlmModels();
  });
  afterAll(async () => {
    await clearLlmModels();
    await teardownTestDatabase();
  });

  test("upsert inserts then refreshes the same natural key", async () => {
    const inserted = await repo.upsert({
      provider: "ollama",
      modelId: "qwen2.5:7b",
      role: "completion",
      displayName: "Qwen2.5 7B",
      toolCalling: true,
    });
    expect(isOk(inserted)).toBe(true);
    const first = unwrapOk(inserted);
    expect(first.modelId).toBe("qwen2.5:7b");
    expect(first.toolCalling).toBe(true);

    const refreshed = await repo.upsert({
      provider: "ollama",
      modelId: "qwen2.5:7b",
      role: "completion",
      displayName: "Qwen2.5 7B (refreshed)",
      toolCalling: false,
    });
    expect(isOk(refreshed)).toBe(true);
    const second = unwrapOk(refreshed);
    expect(second.id).toBe(first.id); // same row, no duplicate
    expect(second.displayName).toBe("Qwen2.5 7B (refreshed)");
    expect(second.toolCalling).toBe(false);
  });

  test("setDefault enforces one default per (provider, role)", async () => {
    await repo.upsert({
      provider: "openrouter",
      modelId: "openai/gpt-4o-mini",
      role: "completion",
    });
    await repo.upsert({
      provider: "openrouter",
      modelId: "openai/gpt-4o",
      role: "completion",
    });

    await repo.setDefault({
      provider: "openrouter",
      role: "completion",
      modelId: "openai/gpt-4o-mini",
    });
    const initial = await repo.getDefault("openrouter", "completion");
    expect(unwrapOk(initial)?.modelId).toBe("openai/gpt-4o-mini");

    await repo.setDefault({
      provider: "openrouter",
      role: "completion",
      modelId: "openai/gpt-4o",
    });
    const promoted = await repo.getDefault("openrouter", "completion");
    expect(unwrapOk(promoted)?.modelId).toBe("openai/gpt-4o");

    // Old default must have been demoted (partial unique would have
    // tripped otherwise).
    const all = await repo.list({ provider: "openrouter", role: "completion" });
    const defaults = unwrapOk(all).filter(
      (m) => m.isDefault && m.role === "completion",
    );
    expect(defaults.length).toBe(1);
    expect(defaults[0]?.modelId).toBe("openai/gpt-4o");
  });

  test("setToolCalling flips the flag without touching the rest", async () => {
    const upserted = await repo.upsert({
      provider: "ollama",
      modelId: "gemma4:e4b",
      role: "completion",
      toolCalling: true,
    });
    const row = unwrapOk(upserted);
    const updated = await repo.setToolCalling(row.id, false);
    expect(unwrapOk(updated).toolCalling).toBe(false);
    expect(unwrapOk(updated).displayName).toBe(row.displayName);
  });

  test("isEmpty returns false once any row is present", async () => {
    const empty = await repo.isEmpty();
    expect(unwrapOk(empty)).toBe(false);
  });

  test("disableStale disables rows not seen this pass, keeps fresh ones, re-enables on return", async () => {
    await clearLlmModels();
    const stale = new Date("2020-01-01T00:00:00Z");
    const fresh = new Date("2020-01-02T00:00:00Z");
    await repo.upsert({
      provider: "ollama",
      modelId: "vanished:1",
      role: "completion",
      lastSeenAt: stale,
    });
    await repo.upsert({
      provider: "ollama",
      modelId: "present:1",
      role: "completion",
      lastSeenAt: fresh,
    });

    // Cutoff == the fresh stamp: strictly-older rows are swept, equal ones kept.
    const disabled = await repo.disableStale("ollama", fresh);
    expect(unwrapOk(disabled)).toBe(1);

    const rows = unwrapOk(await repo.list({ provider: "ollama" }));
    expect(rows.find((r) => r.modelId === "vanished:1")?.enabled).toBe(false);
    expect(rows.find((r) => r.modelId === "present:1")?.enabled).toBe(true);

    // A model that re-appears is re-enabled by the next discovery pass, which
    // always upserts with `enabled: true` (see refresh*Catalog).
    await repo.upsert({
      provider: "ollama",
      modelId: "vanished:1",
      role: "completion",
      enabled: true,
      lastSeenAt: new Date("2020-01-03T00:00:00Z"),
    });
    const after = unwrapOk(await repo.list({ provider: "ollama" }));
    expect(after.find((r) => r.modelId === "vanished:1")?.enabled).toBe(true);
  });

  test("a swept default is no longer returned by getDefault", async () => {
    await clearLlmModels();
    await repo.upsert({
      provider: "ollama",
      modelId: "old-default:1",
      role: "completion",
      lastSeenAt: new Date("2020-01-01T00:00:00Z"),
    });
    await repo.setDefault({
      provider: "ollama",
      role: "completion",
      modelId: "old-default:1",
    });
    expect(
      unwrapOk(await repo.getDefault("ollama", "completion"))?.modelId,
    ).toBe("old-default:1");

    // setDefault stamps the row's updatedAt but not lastSeenAt, so a later
    // refresh that doesn't re-advertise it sweeps it; getDefault filters on
    // enabled, so the stale default stops being selected.
    await repo.disableStale("ollama", new Date("2020-06-01T00:00:00Z"));
    expect(unwrapOk(await repo.getDefault("ollama", "completion"))).toBeNull();
  });
});
