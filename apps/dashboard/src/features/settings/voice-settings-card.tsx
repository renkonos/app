import {
  cn,
  Field,
  FieldContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@renkonos/ui";
import { Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { SettingsCard } from "~/components/settings-card";
import {
  DEFAULT_TTS_VOICE_ID,
  readAutoSpeakDefault,
  readTtsVoicePreference,
  saveAutoSpeakDefault,
  saveTtsVoicePreference,
  TTS_VOICE_PRESETS,
} from "~/lib/voice-settings";
import { SettingsRow } from "./settings-row";
import { SETTINGS_CONTROL_INTERACTIVE_CLASS } from "./settings-styles";

type VoiceSettingsCardProps = {
  /** Whether a TTS sidecar is configured — gates the voice picker (the browser fallback voice doesn't take a pocket-tts preset). */
  ttsAvailable: boolean;
};

/**
 * Auto-speak default + sidecar voice preset — per-browser localStorage
 * preferences (`~/lib/voice-settings`), not part of the saved `Settings`
 * document, so unlike sidecar connection config they're editable directly
 * here rather than through the settings form / save bar.
 */
export function VoiceSettingsCard({ ttsAvailable }: VoiceSettingsCardProps) {
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [voiceId, setVoiceId] = useState(DEFAULT_TTS_VOICE_ID);

  // Read after mount — SSR always renders the unset default, avoiding a hydration mismatch.
  useEffect(() => {
    setAutoSpeak(readAutoSpeakDefault());
    setVoiceId(readTtsVoicePreference());
  }, []);

  return (
    <SettingsCard
      icon={Volume2}
      title="Voice"
      description="Preferences for spoken assistant replies in chat."
    >
      <div className="divide-y divide-border/40 rounded-lg border border-border/50 bg-muted/10 p-4">
        <SettingsRow
          name="Auto-speak replies"
          blurb="Speak new assistant replies as they stream in, without clicking play."
        >
          <Switch
            checked={autoSpeak}
            onCheckedChange={(checked) => {
              setAutoSpeak(checked);
              saveAutoSpeakDefault(checked);
            }}
            aria-label="Auto-speak replies"
          />
        </SettingsRow>
        <SettingsRow
          name="Voice"
          blurb={
            ttsAvailable
              ? "Used for sidecar text-to-speech playback."
              : "Configure a TTS sidecar to pick a voice — auto-speak still works through the browser's built-in voice until then."
          }
        >
          <Field>
            <FieldContent>
              <Select
                value={voiceId}
                onValueChange={(next) => {
                  if (next === null) return;
                  setVoiceId(next);
                  saveTtsVoicePreference(next);
                }}
              >
                <SelectTrigger
                  id="tts-voice"
                  aria-label="Voice"
                  className={cn(SETTINGS_CONTROL_INTERACTIVE_CLASS, "w-full")}
                  disabled={!ttsAvailable}
                >
                  <SelectValue placeholder="Select voice" />
                </SelectTrigger>
                <SelectContent>
                  {TTS_VOICE_PRESETS.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldContent>
          </Field>
        </SettingsRow>
      </div>
    </SettingsCard>
  );
}
