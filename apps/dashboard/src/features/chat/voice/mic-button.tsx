import { Button, cn, Spinner } from "@renkonos/ui";
import { Mic, Square } from "lucide-react";
import { ComposerAction } from "../composer/composer-action";
import { useDictation } from "./use-dictation";

type MicButtonProps = {
  /** Called with the transcript so the composer can fill its input for review. */
  onTranscript: (text: string) => void;
};

/**
 * Composer push-to-talk button. Sits in the composer's action bar next to send/stop.
 */
export function MicButton({ onTranscript }: MicButtonProps) {
  const { state, toggle, audioLevel } = useDictation(onTranscript);
  const recording = state === "recording";

  return (
    <ComposerAction
      tooltip={recording ? "Stop & transcribe" : "Dictate"}
      side="top"
    >
      <div className="relative inline-flex items-center justify-center">
        {recording && (
          <span
            className="absolute inset-0 rounded-full bg-destructive/30 transition-transform duration-75 ease-out"
            style={{
              transform: `scale(${1 + audioLevel * 0.7})`,
              opacity: 0.3 + audioLevel * 0.7,
            }}
          />
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={toggle}
          disabled={state === "transcribing"}
          aria-pressed={recording}
          aria-label="Dictate a message"
          className={cn(
            "relative z-10 size-8",
            recording ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {state === "transcribing" ? (
            <Spinner aria-hidden />
          ) : recording ? (
            <Square className="size-4" />
          ) : (
            <Mic className="size-4" />
          )}
        </Button>
      </div>
    </ComposerAction>
  );
}
