import { Button, cn } from "@renkonos/ui";
import {
  ArrowUp,
  Infinity as InfinityIcon,
  Paperclip,
  Square,
} from "lucide-react";
import type React from "react";
import { ComposerAction } from "./composer-action";

export type ComposerActionBarProps = {
  leadingSlot?: React.ReactNode;
  trailingSlot?: React.ReactNode;
  /** Leftmost trailing control (e.g. context-usage ring). */
  contextSlot?: React.ReactNode;
  micButton?: React.ReactNode;
  isBusy: boolean;
  canSend: boolean;
  onStop: () => void;
  onSubmit: () => void;
  onAttach?: () => void;
};

/**
 * Bottom rail: Agent badge + model slot on the left; context / attach / mic /
 * send on the right. Sharp radius on chrome, filled circle on send —
 * Cursor-shaped, Japandi-colored.
 */
export const ComposerActionBar = ({
  leadingSlot,
  trailingSlot,
  contextSlot,
  micButton,
  isBusy,
  canSend,
  onStop,
  onSubmit,
  onAttach,
}: ComposerActionBarProps) => (
  <div className="flex w-full items-center justify-between gap-2 px-2.5 py-2">
    <div className="flex min-w-0 items-center gap-1.5">
      <span
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md max-sm:hidden border border-border/40 bg-muted/40 px-2 py-1 font-mono text-[11px] font-medium uppercase tracking-widest text-muted-foreground"
        title="RenkonOS agent"
      >
        <InfinityIcon className="size-3.5 opacity-80" aria-hidden />
        Agent
      </span>
      <div className="flex min-w-0 items-center gap-1.5">{leadingSlot}</div>
    </div>

    <div className="flex shrink-0 items-center gap-0.5">
      {contextSlot}
      {onAttach ? (
        <ComposerAction tooltip="Reference a source @">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={onAttach}
            aria-label="Reference a source"
            className="size-8 text-muted-foreground"
          >
            <Paperclip className="size-4" />
          </Button>
        </ComposerAction>
      ) : null}
      {micButton}
      {trailingSlot}
      {isBusy ? (
        <ComposerAction tooltip="Stop generation">
          <Button
            type="button"
            size="icon"
            variant="destructive"
            onClick={onStop}
            aria-label="Stop generation"
            className="size-8 rounded-full"
          >
            <Square className="size-3.5" />
          </Button>
        </ComposerAction>
      ) : (
        <ComposerAction tooltip="Send ↩">
          <Button
            type="button"
            size="icon"
            variant="default"
            onClick={onSubmit}
            disabled={!canSend}
            aria-label="Send message"
            className={cn("size-8 rounded-full", !canSend && "opacity-40")}
          >
            <ArrowUp className="size-4" />
          </Button>
        </ComposerAction>
      )}
    </div>
  </div>
);
