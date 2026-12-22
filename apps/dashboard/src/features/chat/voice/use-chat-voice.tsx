import type { UIMessage } from "@tanstack/ai";
import type { ReactNode } from "react";
import { toast } from "sonner";
import type { ChatStatus, MessageListVoice } from "../message-list";
import { AutoSpeakToggle } from "./auto-speak-toggle";
import { type SpeechController, useSpeech } from "./use-speech";

type UseChatVoiceParams = {
  enabled: boolean;
  messages: UIMessage[];
  status: ChatStatus;
};

type ChatVoice = {
  speech: SpeechController;
  /** Per-message speaker props for `MessageList` (undefined when voice is off). */
  messageVoice: MessageListVoice | undefined;
  /** Composer auto-speak toggle node (undefined when voice is off). */
  voiceControls: ReactNode;
};

/**
 * Chat-facing wrapper over `useSpeech`: adds the toast on TTS failure and
 * builds the ready-to-render voice props for `MessageList` and the composer,
 * keeping the pane thin.
 */
export function useChatVoice(params: UseChatVoiceParams): ChatVoice {
  const speech = useSpeech({
    ...params,
    onError: () =>
      toast.error("Voice unavailable", {
        description: "The text-to-speech service could not be reached.",
      }),
  });

  return !speech.available
    ? { speech, messageVoice: undefined, voiceControls: undefined }
    : {
        speech,
        messageVoice: {
          available: true,
          speakingMessageId: speech.speakingMessageId,
          onSpeak: speech.speak,
        },
        voiceControls: (
          <AutoSpeakToggle
            autoSpeak={speech.autoSpeak}
            onToggle={speech.toggleAutoSpeak}
          />
        ),
      };
}
