import {
  type ArtifactReference,
  DEFAULT_WORKSPACE_TIMEZONE,
  type InferenceProviderType,
  resolveIntlTimeZone,
  zonedCalendarDay,
} from "@renkonos/core";
import type { SystemModelMessage } from "ai";
import { CHAT_SYSTEM_PROMPT } from "./system-prompt";

/**
 * Calendar day + weekday in the workspace's timezone. Day-granular (not
 * wall-clock) so the system prefix stays byte-identical within a local day and
 * provider prompt caches (and our compaction prefix-stability) can actually
 * hit.
 *
 * The zone is named, not just applied: "yesterday" has to resolve in the same
 * frame the artifact tools bucket in (issue #254), and the model can only
 * reconcile a bucket key with this anchor if it knows which frame both are in.
 */
export function formatAgentDateContext(
  now: Date,
  timezone: string = DEFAULT_WORKSPACE_TIMEZONE,
): string {
  const zone = resolveIntlTimeZone(timezone);
  const ymd = zonedCalendarDay(now, zone);
  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: zone,
  }).format(now);
  return `Current date: ${ymd} (${weekday}, ${zone}). Use this as the anchor for any relative time expressions in the user's question.`;
}

export const withDateContext = (
  systemPrompt: string,
  now: Date = new Date(),
  timezone?: string,
): string => `${systemPrompt}\n\n${formatAgentDateContext(now, timezone)}`;

/**
 * Most types worth naming in the prompt. Past this the list stops being a
 * vocabulary and starts being a corpus dump paid for on every step.
 */
const MAX_LISTED_TYPES = 40;
/** Types are free-form user data; a long one is a mistake or an injection try. */
const MAX_TYPE_CHARS = 48;

/**
 * Types are attacker-influenceable — a hostile document can be ingested under
 * a chosen type, and this note lands in the *system* prompt. So each value is
 * flattened to one line, length-capped and quoted: it reads as a data list,
 * not as instructions. Anything discarded here is still reachable through the
 * tools; only the convenience listing is bounded.
 */
const sanitizeType = (type: string): string =>
  JSON.stringify(type.replace(/\s+/g, " ").trim().slice(0, MAX_TYPE_CHARS));

/**
 * Names the workspace's actual artifact types.
 *
 * Types are free-form per workspace, so without this the model guesses a
 * plausible string and gets zero hits — observed costing four extra tool
 * calls on one turn (`journal` when the workspace uses `daily-journal`).
 */
export function withWorkspaceTypes(
  systemPrompt: string,
  types: readonly string[],
): string {
  if (types.length === 0) return systemPrompt;
  const listed = types.slice(0, MAX_LISTED_TYPES).map(sanitizeType).join(", ");
  const rest = types.length - MAX_LISTED_TYPES;
  const more =
    rest > 0 ? ` (+${rest} more — use artifact_list to see them)` : "";
  return `${systemPrompt}\n\nArtifact types in this workspace: ${listed}${more}. These are the only values a \`type\` filter matches — use one verbatim rather than guessing a plausible name, and omit the filter when none fits.`;
}

/**
 * Bounded note naming attached artifacts. Returned alone (not folded into the
 * stable prefix) so `@` chips don't invalidate a cached system prompt.
 */
export function formatReferenceNote(
  references: readonly ArtifactReference[],
): string | null {
  if (references.length === 0) return null;
  const lines = references
    .map((r) => `- "${r.title}" (artifactId: ${r.artifactId})`)
    .join("\n");
  return `The user attached the following artifact(s) to their latest message. Read them with the artifact_get tool when answering:\n${lines}`;
}

export type ComposeAgentSystemInput = {
  workspaceTypes: readonly string[];
  references: readonly ArtifactReference[];
  /** Completion provider; only OpenRouter gets anthropic cacheControl. */
  provider: InferenceProviderType | undefined;
  now?: Date;
  /** Workspace zone for the date anchor; UTC when unknown. */
  timezone?: string;
  basePrompt?: string;
};

const OPENROUTER_CACHE_OPTS = {
  anthropic: { cacheControl: { type: "ephemeral" as const } },
};

/**
 * Stable prefix (base + types + day date) vs dynamic reference note.
 *
 * OpenRouter: stable system message carries anthropic `cacheControl` so the
 * big prefix can be reused; reference note is a second system message after
 * the breakpoint. Other providers: plain string (no fake cache opts).
 */
export function composeAgentSystem(
  input: ComposeAgentSystemInput,
): string | SystemModelMessage[] {
  const base = input.basePrompt ?? CHAT_SYSTEM_PROMPT;
  const stable = withDateContext(
    withWorkspaceTypes(base, input.workspaceTypes),
    input.now ?? new Date(),
    input.timezone,
  );
  const refNote = formatReferenceNote(input.references);

  if (input.provider === "openrouter") {
    const messages: SystemModelMessage[] = [
      {
        role: "system",
        content: stable,
        providerOptions: OPENROUTER_CACHE_OPTS,
      },
    ];
    if (refNote) messages.push({ role: "system", content: refNote });
    return messages;
  }

  return refNote ? `${stable}\n\n${refNote}` : stable;
}
