import { match as matchResult } from "@onrails/result";
import type { Settings } from "@renkonos/core";
import type { LlmModelRepository } from "@renkonos/storage";
import type { AgentModelDescriptor } from "./model";

/**
 * Where a resolved context window came from. Carried alongside the number
 * because both consumers need to explain themselves: the turn logs which
 * budget compaction ran against, and the UI has to say *why* it can't show a
 * percentage rather than silently rendering a bare token count.
 */
export type ContextWindowSource = "configured" | "catalog" | "unknown";

export type ContextWindow = {
  /** Usable window in tokens, or null when no budget is known. */
  tokens: number | null;
  source: ContextWindowSource;
};

const UNKNOWN: ContextWindow = { tokens: null, source: "unknown" };

/**
 * The single source of truth for "how big is this model's context window".
 *
 * Two consumers depend on this number and used to look it up independently —
 * the chat turn (as the compaction budget) and the model-info DTO (as the UI's
 * context gauge). Two lookups meant a change to one silently disagreed with the
 * other: adding `agent.contextLength` fixed compaction while leaving the gauge
 * blank. One resolver, one answer.
 *
 * `agent.contextLength` wins over the catalog. It has to: Ollama rows carry no
 * `contextLength` at all, because the served window is a runtime setting
 * (`num_ctx`) rather than a property of the model tag (#237).
 *
 * Resolves to `unknown` rather than a guess when neither source has a value —
 * compaction then stays disabled and the gauge omits its percentage, which is
 * honest in both places.
 */
export async function resolveContextWindow(
  llmModelRepo: LlmModelRepository,
  descriptor: AgentModelDescriptor | undefined,
  settings: Settings,
): Promise<ContextWindow> {
  const configured = settings.agent.contextLength;
  if (configured) return { tokens: configured, source: "configured" };
  if (!descriptor) return UNKNOWN;

  const row = await llmModelRepo.findByProviderAndModelId(
    descriptor.provider,
    descriptor.modelId,
  );
  // A repo failure degrades to "unknown" rather than propagating: a missing
  // budget disables compaction and a display, but must never fail a turn.
  const fromCatalog = matchResult(
    row,
    (r) => r?.contextLength ?? null,
    () => null,
  );
  return fromCatalog === null
    ? UNKNOWN
    : { tokens: fromCatalog, source: "catalog" };
}
