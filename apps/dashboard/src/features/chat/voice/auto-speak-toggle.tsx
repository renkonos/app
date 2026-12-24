import { Button, cn } from "@renkonos/ui";
import { Volume2, VolumeX } from "lucide-react";
import { ComposerAction } from "../composer/composer-action";

type AutoSpeakToggleProps = {
  autoSpeak: boolean;
  onToggle: () => void;
};

/**
 * Composer toggle for auto-speaking assistant replies. Sits in the composer's action bar next to send/stop.
 */
export const AutoSpeakToggle = ({
  autoSpeak,
  onToggle,
}: AutoSpeakToggleProps) => (
  <ComposerAction
    tooltip={autoSpeak ? "Auto-speak on" : "Auto-speak off"}
    side="top"
  >
    <Button
      type="button"
      size="icon"
      variant="ghost"
      onClick={onToggle}
      aria-label="Toggle auto-speak"
      aria-pressed={autoSpeak}
      className={cn(
        "size-8",
        autoSpeak ? "text-primary" : "text-muted-foreground",
      )}
    >
      {autoSpeak ? (
        <Volume2 className="size-4" />
      ) : (
        <VolumeX className="size-4" />
      )}
    </Button>
  </ComposerAction>
);
