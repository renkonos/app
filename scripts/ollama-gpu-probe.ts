#!/usr/bin/env bun

/**
 * Prints where Ollama is currently running inference, for `health-check.sh` to
 * act on. One line, parsed by the caller:
 *
 *   idle                    — nothing loaded, nothing to conclude
 *   gpu <model> <percent>   — weights are (mostly) in VRAM
 *   cpu <model> <percent>   — silent CPU fallback
 *   unknown <reason>        — could not tell; the caller stays quiet
 *
 * Deliberately passive: it never sends a warmup request. `doctor` does force a
 * load, which is right for an on-demand diagnostic, but at the health timer's
 * 60s cadence that would pin a model in VRAM forever and defeat
 * OLLAMA_KEEP_ALIVE. In normal use the box has something loaded most of the
 * time, so a real fallback surfaces within minutes anyway.
 *
 * Usage: bun scripts/ollama-gpu-probe.ts [ollama-host]
 */

import {
  classifyVramResidency,
  OllamaPsSchema,
  vramPercent,
} from "../packages/core/llm/ollama-vram";

const DEFAULT_HOST = "http://localhost:11434";
const REQUEST_TIMEOUT_MS = 5_000;

/**
 * `host.docker.internal` is how the containers name the host; from the host
 * itself it does not resolve, and .env.prod holds the containers' value.
 */
const toLocalHost = (host: string): string =>
  host.replace("host.docker.internal", "localhost");

const rawHost =
  process.argv[2] ?? process.env.RENKONOS_OLLAMA_HOST ?? DEFAULT_HOST;
const host = toLocalHost(rawHost).replace(/\/$/, "");

try {
  const response = await fetch(`${host}/api/ps`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    console.log(`unknown /api/ps returned ${response.status}`);
    process.exit(0);
  }
  const parsed = OllamaPsSchema.safeParse(await response.json());
  if (!parsed.success) {
    console.log("unknown could not parse /api/ps");
    process.exit(0);
  }

  const residency = classifyVramResidency(parsed.data);
  console.log(
    residency.kind === "idle"
      ? "idle"
      : `${residency.kind} ${residency.model} ${vramPercent(residency.fraction)}`,
  );
} catch (error) {
  // Unreachable Ollama is the Ollama check's business, not this one's — the
  // health script already fails on a down stack, and paging twice for one cause
  // is how an alert channel becomes noise.
  console.log(
    `unknown ${error instanceof Error ? error.message : String(error)}`,
  );
}
