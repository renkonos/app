import { z } from "zod";

/** `/api/ps` — what Ollama currently holds loaded, and where. */
export const OllamaPsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      size: z.number(),
      /** Absent or 0 when the weights are in RAM rather than VRAM. */
      size_vram: z.number().optional(),
    }),
  ),
});

export type OllamaPs = z.infer<typeof OllamaPsSchema>;
export type LoadedModel = OllamaPs["models"][number];

/**
 * Partial offload is normal for a model larger than free VRAM, and still runs
 * on the GPU. A full CPU fallback shows a `size_vram` of 0 (or near it), so the
 * question is "mostly resident?" rather than "fully resident?".
 */
export const VRAM_RESIDENT_THRESHOLD = 0.5;

export type VramResidency =
  /** Nothing loaded, so nothing to conclude — not a failure. */
  | { kind: "idle" }
  | { kind: "gpu"; model: string; fraction: number }
  | { kind: "cpu"; model: string; fraction: number };

/**
 * Where Ollama is actually running inference.
 *
 * GPU discovery can time out at service start ("llama-server GPU discovery
 * watchdog timed out") and fall back to CPU with nothing surfacing it: `ollama
 * serve` stays up, `/api/tags` answers, and `/metrics` records no fallback
 * because a slow-but-working provider never takes an error path. The only trace
 * is a loaded model whose weights sit in RAM.
 *
 * When several models are loaded the least-resident one decides: one model on
 * CPU is the degradation worth reporting even if another sits in VRAM.
 */
export const classifyVramResidency = (ps: OllamaPs): VramResidency => {
  const fractions = ps.models.map((model) => ({
    model: model.name,
    fraction: model.size > 0 ? (model.size_vram ?? 0) / model.size : 0,
  }));
  const worst = fractions.reduce<(typeof fractions)[number] | undefined>(
    (lowest, current) =>
      lowest === undefined || current.fraction < lowest.fraction
        ? current
        : lowest,
    undefined,
  );

  if (worst === undefined) return { kind: "idle" };
  return worst.fraction > VRAM_RESIDENT_THRESHOLD
    ? { kind: "gpu", model: worst.model, fraction: worst.fraction }
    : { kind: "cpu", model: worst.model, fraction: worst.fraction };
};

/** Percent for a human-readable message, e.g. `100` or `0`. */
export const vramPercent = (fraction: number): string =>
  `${(fraction * 100).toFixed(0)}`;
