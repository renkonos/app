import { cn } from "@renkonos/ui";
import { KIND_META, type Suggestion } from "./starter-suggestions";

type SuggestionGridProps = {
  suggestions: Suggestion[];
  onSelect: (prompt: string) => void;
};

/**
 * Starter cards. Shared by the chat-level empty state (no conversation yet)
 * and the new-conversation callout (conversation exists, no turns yet) so both
 * entry points offer the same first move.
 */
export const SuggestionGrid = ({
  suggestions,
  onSelect,
}: SuggestionGridProps) => (
  <ul
    className="mt-6 grid w-full gap-2 sm:grid-cols-2"
    aria-label="Suggested prompts"
  >
    {suggestions.map((s) => (
      <li key={s.prompt} className="h-full">
        <SuggestionCard suggestion={s} onSelect={onSelect} />
      </li>
    ))}
  </ul>
);

type SuggestionCardProps = {
  suggestion: Suggestion;
  onSelect: (prompt: string) => void;
};

function SuggestionCard({ suggestion, onSelect }: SuggestionCardProps) {
  const meta = KIND_META[suggestion.kind];
  const Icon = meta.icon;

  return (
    <button
      type="button"
      onClick={() => onSelect(suggestion.prompt)}
      className={cn(
        "group/suggestion h-full w-full rounded-md border border-border/60 bg-secondary/40 p-3 text-left",
        "transition-colors hover:border-primary/40 hover:bg-secondary/70",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-md",
            "border border-primary/20 bg-primary/10 text-primary",
            "transition-colors group-hover/suggestion:border-primary/40 group-hover/suggestion:bg-primary/15",
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            {meta.label}
          </span>
          <span className="truncate text-sm font-medium leading-snug">
            {suggestion.title}
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">
            {suggestion.prompt}
          </span>
        </div>
      </div>
    </button>
  );
}
