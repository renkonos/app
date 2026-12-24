import { cn, Spinner } from "@renkonos/ui";
import type { ToolCallPart, UIMessage } from "@tanstack/ai";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { ThinkingStep, ToolStep } from "./activity-step";
import type { ActivityStep } from "./message-blocks";
import { toolCallView } from "./tool-call-view";
import { activitySummary } from "./tool-copy";
import { renderToolFigure } from "./tool-render-registry";

type ActivityBlockProps = {
  message: UIMessage;
  steps: readonly ActivityStep[];
  /** A run still adds to this block. */
  isLive: boolean;
};

const isCall = (step: ActivityStep): step is ToolCallPart =>
  step.type === "tool-call";

const isOpenCall = (message: UIMessage, step: ActivityStep): boolean =>
  !isCall(step) ||
  ["input-streaming", "input-available"].includes(
    toolCallView(message, step, true).state,
  );

type FoldToggleProps = {
  open: boolean;
  listId: string;
  count: number;
  failed: number;
  summary: string;
  onToggle: () => void;
};

/** The one line that finished work folds into. */
const FoldToggle = ({
  open,
  listId,
  count,
  failed,
  summary,
  onToggle,
}: FoldToggleProps) => (
  <button
    type="button"
    aria-expanded={open}
    aria-controls={listId}
    onClick={onToggle}
    className="-mx-1.5 flex min-h-7 min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
  >
    <ChevronRight
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
        open && "rotate-90",
      )}
    />
    <span className="shrink-0 tabular-nums">{count} steps</span>
    {!open && <span className="min-w-0 truncate opacity-80">{summary}</span>}
    {failed > 0 && (
      <span className="shrink-0 tabular-nums text-destructive">
        {failed} failed
      </span>
    )}
  </button>
);

/**
 * The agent's work between two pieces of prose. It shows each step while the
 * run goes, then folds into one line so that the answer stays the main thing.
 * A chart is a result and not a log, so it stays in view.
 */
export function ActivityBlock({ message, steps, isLive }: ActivityBlockProps) {
  // Until the user picks, follow the run.
  const [picked, setPicked] = useState<boolean>();
  const listId = useId();
  const calls = steps.filter(isCall);
  const failed = calls.filter(
    (call) => toolCallView(message, call, isLive).state === "output-error",
  ).length;
  const foldable = steps.length > 1;
  const open = !foldable || (picked ?? isLive);
  const last = steps.at(-1);
  const isBetweenSteps = isLive && !!last && !isOpenCall(message, last);

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-col">
        {foldable && (
          <FoldToggle
            open={open}
            listId={listId}
            count={steps.length}
            failed={failed}
            summary={activitySummary(calls.map(({ name }) => name))}
            onToggle={() => setPicked(!open)}
          />
        )}
        <ol
          id={listId}
          hidden={!open}
          className={cn("flex-col", open && "flex", foldable && "pl-5.5")}
        >
          {steps.map((step, i) =>
            isCall(step) ? (
              <ToolStep
                key={step.id}
                message={message}
                call={step}
                isLive={isLive}
              />
            ) : (
              <ThinkingStep
                // biome-ignore lint/suspicious/noArrayIndexKey: steps only append
                key={i}
                part={step}
                isLive={isLive && i === steps.length - 1}
              />
            ),
          )}
          {isBetweenSteps && (
            <li className="flex min-h-7 items-center gap-2 text-[13px] text-muted-foreground">
              <Spinner aria-hidden className="size-3.5" />
              <span className="shimmer">Thinking</span>
            </li>
          )}
        </ol>
      </div>
      {calls.map((call) => {
        const view = toolCallView(message, call, isLive);
        const figure =
          view.state === "output-available"
            ? renderToolFigure(call.name, view.output)
            : null;
        return figure && <div key={call.id}>{figure}</div>;
      })}
    </div>
  );
}
