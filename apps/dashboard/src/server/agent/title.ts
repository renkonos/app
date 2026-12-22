import { match } from "@onrails/result";
import { isErr, logger, logSwallow, tryAsync } from "@renkonos/core";
import type { ConversationRepository } from "@renkonos/storage";
import { chat } from "@tanstack/ai";
import type { AgentModel } from "./model";

const TITLE_INSTRUCTION = `Generate a short, descriptive title for the following chat conversation.

Rules:
- 3 to 6 words.
- Sentence case (e.g. "Refactor user auth flow").
- No quotes, no trailing punctuation, no surrounding markdown.
- Focus on the topic, not the question form ("Project planning roadmap" not "How do I plan a project").

Conversation:
User: {{user}}
Assistant: {{assistant}}

Title:`;

const TITLE_INPUT_BUDGET = 1500;
const TITLE_OUTPUT_MAX = 80;

/**
 * Replace the auto-seeded conversation title with an LLM-generated 3–6 word
 * summary. `seed` is the exact value `maybeSeedTitle` wrote (threaded
 * through the turn context so the two never recompute it independently).
 *
 * Only fires when the current stored title still equals the seed value —
 * preserves both:
 *  - user-edited titles (current !== seed → skip)
 *  - already-regenerated titles from a prior first turn (current !== seed
 *    on subsequent turns where userText is different → skip)
 *
 * Errors are logged and swallowed; the seeded title remains a usable
 * fallback if generation or persistence fails.
 */
type MaybeRegenerateTitleOptions = {
  model: AgentModel;
  repo: ConversationRepository;
  conversationId: string;
  workspaceId: string;
  /** Seed written by `maybeSeedTitle` (truncate-60 of the user message). */
  seed: string;
  userText: string;
  assistantText: string;
};

export async function maybeRegenerateTitle(
  opts: MaybeRegenerateTitleOptions,
): Promise<void> {
  const { seed } = opts;
  if (!seed) return;
  if (!opts.assistantText.trim()) return;

  const existing = await opts.repo.findById(
    opts.conversationId,
    opts.workspaceId,
  );
  const currentTitle = match(
    existing,
    (conv) => (conv?.title ?? "").trim(),
    () => "",
  );
  if (currentTitle !== seed) return;

  const prompt = TITLE_INSTRUCTION.replace(
    "{{user}}",
    opts.userText.slice(0, TITLE_INPUT_BUDGET),
  ).replace("{{assistant}}", opts.assistantText.slice(0, TITLE_INPUT_BUDGET));

  const generated = await tryAsync(
    chat({
      ...opts.model,
      threadId: `${opts.conversationId}-title`,
      messages: [{ role: "user", content: prompt }],
      stream: false,
    }),
  );
  if (isErr(generated)) {
    logger.warn(
      {
        err: generated.error.message,
        conversationId: opts.conversationId,
      },
      "agent.title: title generation failed",
    );
    return;
  }

  const title = sanitizeTitle(generated.value.text);
  if (!title) return;

  await opts.repo
    .setTitle({
      conversationId: opts.conversationId,
      workspaceId: opts.workspaceId,
      title,
    })
    .then(
      logSwallow("agent.title: setTitle failed", {
        conversationId: opts.conversationId,
      }),
    );
}

function sanitizeTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^[\s"'`*_]+|[\s"'`*_]+$/g, "")
    .replace(/[.!?,;:]+$/, "")
    .slice(0, TITLE_OUTPUT_MAX);
}
