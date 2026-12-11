import {
  type ArtifactReference,
  type MessageUsage,
  MessageUsageSchema,
} from "@renkonos/core";
import type { UIMessage } from "ai";
import { readArtifactReferences } from "~/lib/artifact-reference-part";

/**
 * Extracts persisted/streamed token usage from a UIMessage's untyped
 * `metadata` bag. Both sources attach `{ usage: MessageUsage }` — the
 * stream via `messageMetadata` on the finish part, hydration via
 * `dtoToUIMessage`. Anything malformed degrades to null.
 */
export function messageUsage(message: UIMessage): MessageUsage | null {
  const meta = message.metadata as { usage?: unknown } | undefined;
  const parsed = MessageUsageSchema.safeParse(meta?.usage);
  return parsed.success ? parsed.data : null;
}

/** Compact token count for badges: 950 → "950", 12_345 → "12.3k". */
export function formatTokens(count: number): string {
  if (count < 1000) return String(count);
  const k = count / 1000;
  return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
}

/** Latest assistant turn that reported usage, walking newest → oldest. */
export function lastTurnUsage(messages: UIMessage[]): MessageUsage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "assistant") continue;
    const usage = messageUsage(message);
    if (usage) return usage;
  }
  return null;
}

/**
 * Tokens the *next* turn's prompt will roughly start from: the whole
 * conversation so far as seen by the model on the latest completed
 * assistant turn (its input + its output).
 */
export function lastTurnContextTokens(messages: UIMessage[]): number | null {
  const usage = lastTurnUsage(messages);
  if (!usage) return null;
  if (usage.totalTokens !== null) return usage.totalTokens;
  if (usage.inputTokens !== null) {
    return usage.inputTokens + (usage.outputTokens ?? 0);
  }
  return null;
}

export type ContextUsageSegment = {
  id: "prompt" | "completion" | "conversation";
  label: string;
  tokens: number;
  /** Tailwind background class for the legend swatch + bar segment. */
  swatchClass: string;
};

/**
 * Honest breakdown from what the provider reports — prompt vs completion
 * when both are present, otherwise a single conversation bucket.
 */
export function contextUsageSegments(
  usage: MessageUsage,
): ContextUsageSegment[] {
  const input = usage.inputTokens;
  const output = usage.outputTokens;
  if (input !== null && output !== null) {
    const parts: ContextUsageSegment[] = [];
    if (input > 0) {
      parts.push({
        id: "prompt",
        label: "Prompt",
        tokens: input,
        swatchClass: "bg-muted-foreground/70",
      });
    }
    if (output > 0) {
      parts.push({
        id: "completion",
        label: "Completion",
        tokens: output,
        swatchClass: "bg-status-active",
      });
    }
    return parts;
  }
  const total =
    usage.totalTokens ??
    (input !== null ? input + (output ?? 0) : (output ?? 0));
  return total <= 0
    ? []
    : [
        {
          id: "conversation",
          label: "Conversation",
          tokens: total,
          swatchClass: "bg-primary/70",
        },
      ];
}

/** Deduped artifact references attached across the thread. */
export function conversationSources(
  messages: UIMessage[],
): ArtifactReference[] {
  const byId = new Map<string, ArtifactReference>();
  for (const message of messages) {
    for (const ref of readArtifactReferences(message)) {
      byId.set(ref.artifactId, ref);
    }
  }
  return [...byId.values()];
}
