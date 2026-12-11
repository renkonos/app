import type { StarterContext } from "../load-chat-data";
import { buildSuggestions } from "../starter-suggestions";

/**
 * `/` commands for the composer. Two kinds: **templates**, which fill the
 * input with a canned prompt, and **actions**, which operate on the chat
 * itself. Templates come from the same workspace-derived starters the
 * new-conversation callout renders, which is the point — the callout is only
 * on screen before the first turn, so `/` is what keeps those prompts
 * reachable once the conversation is underway.
 */
export type SlashAction = "new-chat" | "clear-input";

export type SlashCommand = {
  /** Menu row label. */
  label: string;
  /** Secondary detail shown right-aligned in the menu. */
  hint: string;
} & (
  | { kind: "template"; prompt: string }
  | { kind: "action"; action: SlashAction }
);

const ACTIONS: readonly SlashCommand[] = [
  {
    kind: "action",
    action: "new-chat",
    label: "New chat",
    hint: "Start a fresh conversation",
  },
  {
    kind: "action",
    action: "clear-input",
    label: "Clear input",
    hint: "Discard what you've typed",
  },
];

export function slashCommands(ctx: StarterContext): SlashCommand[] {
  const templates = buildSuggestions(ctx).map(
    (s): SlashCommand => ({
      kind: "template",
      prompt: s.prompt,
      label: s.title,
      hint: s.prompt,
    }),
  );
  return [...templates, ...ACTIONS];
}

/** Case-insensitive substring match on label or hint. */
export function filterSlashCommands(
  ctx: StarterContext,
  query: string,
): SlashCommand[] {
  const q = query.trim().toLowerCase();
  const all = slashCommands(ctx);
  return !q
    ? all
    : all.filter(
        (c) =>
          c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q),
      );
}
