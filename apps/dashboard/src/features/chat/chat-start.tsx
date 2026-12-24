import type { StarterContext } from "./load-chat-data";
import { buildSuggestions } from "./starter-suggestions";

/** One line over the composer, before the first turn. */
export const ChatStartHeading = () => (
  <h1 className="px-4 pb-4 text-center font-display text-2xl text-balance sm:text-3xl">
    What do you want to know?
  </h1>
);

const MAX_STARTERS = 3;

type ChatStartersProps = {
  starterContext: StarterContext;
  onSelect: (prompt: string) => void;
  disabled?: boolean;
};

/** First questions that this workspace can answer, as plain text rows. */
export const ChatStarters = ({
  starterContext,
  onSelect,
  disabled,
}: ChatStartersProps) => (
  <div className="px-4 pb-[12vh]">
    <ul
      aria-label="Suggested prompts"
      className="mx-auto flex w-full max-w-184 flex-col divide-y divide-border/50"
    >
      {buildSuggestions(starterContext)
        .slice(0, MAX_STARTERS)
        .map(({ prompt }) => (
          <li key={prompt}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelect(prompt)}
              className="min-h-11 w-full rounded-md px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {prompt}
            </button>
          </li>
        ))}
    </ul>
  </div>
);
