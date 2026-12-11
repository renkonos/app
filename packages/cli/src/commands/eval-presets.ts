import { join } from "node:path";
import { renkonosHome } from "@renkonos/core/uploads";
import { z } from "zod";

const EvalPresetSchema = z.object({
  name: z.string().min(1),
  embeddingProvider: z.enum(["ollama", "openrouter"]),
  embeddingModel: z.string().min(1),
  extractionProvider: z.enum(["ollama", "openrouter"]),
  extractionModel: z.string().min(1),
  concurrency: z.number().int().positive().optional(),
});
export type EvalPreset = z.infer<typeof EvalPresetSchema>;

/** `$RENKONOS_HOME/cli/eval-presets.json` — local, per-machine, never committed. */
const presetsPath = (): string =>
  join(renkonosHome(), "cli", "eval-presets.json");

/**
 * Saved provider/model combos for `bun cli eval`'s interactive picker, keyed
 * by name. A corrupt or partially-invalid file degrades to "no presets"
 * rather than a hard failure — presets are a convenience, not eval state.
 */
export async function loadEvalPresets(): Promise<EvalPreset[]> {
  const file = Bun.file(presetsPath());
  if (!(await file.exists())) return [];
  const raw: unknown = await file.json().catch(() => null);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const parsed = EvalPresetSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Upserts by name — saving under an existing name overwrites it. */
export async function saveEvalPreset(preset: EvalPreset): Promise<void> {
  const presets = await loadEvalPresets();
  const next = [...presets.filter((p) => p.name !== preset.name), preset];
  await Bun.write(presetsPath(), `${JSON.stringify(next, null, 2)}\n`);
}
