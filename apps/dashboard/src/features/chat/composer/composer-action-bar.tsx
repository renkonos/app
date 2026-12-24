import { Button } from "@renkonos/ui";
import { ArrowUp, Plus, Square } from "lucide-react";
import type React from "react";
import { ComposerAction } from "./composer-action";

export type ComposerActionBarProps = {
  /** The model that answers, left of send. */
  modelSlot?: React.ReactNode;
  /** Quiet extras between the model and send (context use, voice). */
  trailingSlot?: React.ReactNode;
  micButton?: React.ReactNode;
  isBusy: boolean;
  canSend: boolean;
  onStop: () => void;
  onSubmit: () => void;
  onAttach: () => void;
};

/**
 * Bottom rail of the composer: what goes into the message on the left, how it
 * is answered on the right. Send is the only filled control, and it is the
 * stop button while a run goes.
 */
export const ComposerActionBar = ({
  modelSlot,
  trailingSlot,
  micButton,
  isBusy,
  canSend,
  onStop,
  onSubmit,
  onAttach,
}: ComposerActionBarProps) => (
  <div className="flex w-full items-center gap-1 px-2 pb-2">
    <ComposerAction tooltip="Reference a source (@)">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        onClick={onAttach}
        aria-label="Reference a source"
        className="size-8 shrink-0 text-muted-foreground"
      >
        <Plus className="size-4" />
      </Button>
    </ComposerAction>

    <div className="ml-auto flex min-w-0 items-center gap-0.5">
      {modelSlot}
      {trailingSlot}
      {micButton}
    </div>
    {isBusy ? (
      <ComposerAction tooltip="Stop (Esc)">
        <Button
          type="button"
          size="icon"
          onClick={onStop}
          aria-label="Stop generation"
          className="size-8 shrink-0"
        >
          <Square className="size-3 fill-current" />
        </Button>
      </ComposerAction>
    ) : (
      <ComposerAction tooltip="Send (Enter)">
        <Button
          type="button"
          size="icon"
          onClick={onSubmit}
          disabled={!canSend}
          aria-label="Send message"
          className="size-8 shrink-0"
        >
          <ArrowUp className="size-4" />
        </Button>
      </ComposerAction>
    )}
  </div>
);
