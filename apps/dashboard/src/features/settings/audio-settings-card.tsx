import {
  Button,
  cn,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import type { LucideIcon } from "lucide-react";
import { Headphones, Mic2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SettingsCard } from "~/components/settings-card";
import {
  AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT,
  DEFAULT_AUDIO_DEVICE_ID,
  readAudioInputDeviceId,
  readAudioOutputDeviceId,
  saveAudioInputDeviceId,
  saveAudioOutputDeviceId,
} from "~/lib/audio-settings";
import { SettingsRow } from "./settings-row";
import {
  SETTINGS_CONTROL_INTERACTIVE_CLASS,
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "./settings-styles";

export type AudioDeviceOption = {
  id: string;
  label: string;
};

const DEFAULT_AUDIO_DEVICE: AudioDeviceOption = {
  id: DEFAULT_AUDIO_DEVICE_ID,
  label: "System default",
};

function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  const windowWithWebkit = window as Window & {
    webkitAudioContext?: typeof AudioContext;
  };
  return window.AudioContext ?? windowWithWebkit.webkitAudioContext;
}

function supportsOutputRouting(): boolean {
  const AudioContextConstructor = getAudioContextConstructor();
  const prototype = AudioContextConstructor?.prototype as
    | (AudioContext & { setSinkId?: unknown })
    | undefined;
  return typeof prototype?.setSinkId === "function";
}

export function deviceLabel(
  device: MediaDeviceInfo,
  kind: "input" | "output",
  index: number,
): string {
  if (device.label) return device.label;
  return `${kind === "input" ? "Microphone" : "Speaker"} ${index + 1}`;
}

export function deviceOptions(
  devices: MediaDeviceInfo[],
  kind: "input" | "output",
): AudioDeviceOption[] {
  const deviceKind = kind === "input" ? "audioinput" : "audiooutput";
  return [
    DEFAULT_AUDIO_DEVICE,
    ...devices
      .filter(
        (device) =>
          device.kind === deviceKind &&
          device.deviceId !== DEFAULT_AUDIO_DEVICE_ID,
      )
      .map((device, index) => ({
        id: device.deviceId,
        label: deviceLabel(device, kind, index),
      })),
  ];
}

export const availablePreference = (
  preference: string,
  options: AudioDeviceOption[],
): string =>
  options.some((option) => option.id === preference)
    ? preference
    : DEFAULT_AUDIO_DEVICE_ID;

type AudioPreferences = {
  inputDeviceId: string;
  outputDeviceId: string;
  setInputDeviceId: (deviceId: string) => void;
  setOutputDeviceId: (deviceId: string) => void;
};

function useAudioPreferences(): AudioPreferences {
  const [inputDeviceId, setInputDeviceId] = useState(DEFAULT_AUDIO_DEVICE_ID);
  const [outputDeviceId, setOutputDeviceId] = useState(DEFAULT_AUDIO_DEVICE_ID);
  useEffect(() => {
    const syncPreferences = () => {
      setInputDeviceId(readAudioInputDeviceId());
      setOutputDeviceId(readAudioOutputDeviceId());
    };
    syncPreferences();
    window.addEventListener(
      AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT,
      syncPreferences,
    );
    return () =>
      window.removeEventListener(
        AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT,
        syncPreferences,
      );
  }, []);

  return {
    inputDeviceId,
    outputDeviceId,
    setInputDeviceId,
    setOutputDeviceId,
  };
}

type AudioDeviceCatalog = {
  inputDevices: AudioDeviceOption[];
  outputDevices: AudioDeviceOption[];
  looksUnlabeled: boolean;
};

// Without a mic/camera permission grant, browsers still list one entry per
// audio device but blank out `label` — undistinguishable in the picker.
export const hasUnlabeledDevices = (devices: MediaDeviceInfo[]): boolean =>
  devices.some(
    (device) =>
      (device.kind === "audioinput" || device.kind === "audiooutput") &&
      device.label === "",
  );

async function enumerateAudioDevices(
  mediaDevices: MediaDevices,
): Promise<AudioDeviceCatalog> {
  const devices = await mediaDevices.enumerateDevices();
  return {
    inputDevices: deviceOptions(devices, "input"),
    outputDevices: deviceOptions(devices, "output"),
    looksUnlabeled: hasUnlabeledDevices(devices),
  };
}

function useAudioDeviceCatalog() {
  const [inputDevices, setInputDevices] = useState<AudioDeviceOption[]>([
    DEFAULT_AUDIO_DEVICE,
  ]);
  const [outputDevices, setOutputDevices] = useState<AudioDeviceOption[]>([
    DEFAULT_AUDIO_DEVICE,
  ]);
  const [outputRoutingSupported, setOutputRoutingSupported] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(true);
  const [looksUnlabeled, setLooksUnlabeled] = useState(false);
  const [isRequestingLabels, setIsRequestingLabels] = useState(false);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.enumerateDevices) {
      if (mountedRef.current) setIsRefreshing(false);
      return;
    }
    if (mountedRef.current) setIsRefreshing(true);
    try {
      const catalog = await enumerateAudioDevices(mediaDevices);
      if (!mountedRef.current) return;
      setInputDevices(catalog.inputDevices);
      setOutputDevices(catalog.outputDevices);
      setLooksUnlabeled(catalog.looksUnlabeled);
    } catch {
      // Keep the system default option available when enumeration is blocked.
    } finally {
      if (mountedRef.current) setIsRefreshing(false);
    }
  }, []);

  // Mic access is the only cross-browser way to unlock real device labels
  // (inputs and outputs alike). Only fired from an explicit "Enable device
  // names" click — never on mount — to avoid an unprompted permission dialog.
  const requestLabels = useCallback(async () => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.getUserMedia) return;
    setIsRequestingLabels(true);
    try {
      const stream = await mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      await refresh();
    } catch {
      // Permission denied — leave the generic fallback labels in place.
    } finally {
      if (mountedRef.current) setIsRequestingLabels(false);
    }
  }, [refresh]);

  useEffect(() => {
    mountedRef.current = true;
    setOutputRoutingSupported(supportsOutputRouting());
    void refresh();

    const mediaDevices = navigator.mediaDevices;
    mediaDevices?.addEventListener("devicechange", refresh);
    return () => {
      mountedRef.current = false;
      mediaDevices?.removeEventListener("devicechange", refresh);
    };
  }, [refresh]);

  return {
    inputDevices,
    outputDevices,
    outputRoutingSupported,
    isRefreshing,
    looksUnlabeled,
    isRequestingLabels,
    requestLabels,
  };
}

type AudioDeviceFieldProps = {
  id: string;
  label: string;
  value: string;
  devices: AudioDeviceOption[];
  icon: LucideIcon;
  description: string;
  disabled: boolean;
  onChange: (value: string) => void;
};

const AudioDeviceField = ({
  id,
  label,
  value,
  devices,
  icon: Icon,
  description,
  disabled,
  onChange,
}: AudioDeviceFieldProps) => (
  <Field>
    <FieldLabel htmlFor={id} className={SETTINGS_LABEL_CLASS}>
      {label}
    </FieldLabel>
    <FieldContent>
      <Select
        value={value}
        onValueChange={(nextValue) => {
          if (nextValue !== null) onChange(nextValue);
        }}
      >
        <SelectTrigger
          id={id}
          className={cn(SETTINGS_CONTROL_INTERACTIVE_CLASS, "w-full")}
          disabled={disabled}
        >
          <SelectValue placeholder={`Select ${label.toLowerCase()}`} />
        </SelectTrigger>
        <SelectContent>
          {devices.map((device) => (
            <SelectItem key={device.id} value={device.id}>
              <Icon aria-hidden className="size-3.5" />
              {device.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
        {description}
      </FieldDescription>
    </FieldContent>
  </Field>
);

type AudioDeviceRowProps = {
  name: string;
  blurb: string;
  field: AudioDeviceFieldProps;
};

const AudioDeviceRow = ({ name, blurb, field }: AudioDeviceRowProps) => (
  <SettingsRow name={name} blurb={blurb}>
    <AudioDeviceField {...field} />
  </SettingsRow>
);

type AudioSettingsRowsProps = {
  preferences: AudioPreferences;
  catalog: ReturnType<typeof useAudioDeviceCatalog>;
};

function AudioSettingsRows({ preferences, catalog }: AudioSettingsRowsProps) {
  const inputDeviceId = availablePreference(
    preferences.inputDeviceId,
    catalog.inputDevices,
  );
  const outputDeviceId = availablePreference(
    preferences.outputDeviceId,
    catalog.outputDevices,
  );

  return (
    <div className="divide-y divide-border/40 rounded-lg border border-border/50 bg-muted/10 p-4">
      <AudioDeviceRow
        name="Input device"
        blurb="Used when recording dictation."
        field={{
          id: "audio-input-device",
          label: "Microphone",
          value: inputDeviceId,
          devices: catalog.inputDevices,
          icon: Mic2,
          description:
            "Device selection is applied the next time dictation starts.",
          disabled: catalog.isRefreshing && catalog.inputDevices.length === 1,
          onChange: (value) => {
            preferences.setInputDeviceId(value);
            saveAudioInputDeviceId(value);
          },
        }}
      />
      <AudioDeviceRow
        name="Output device"
        blurb="Used for sidecar text-to-speech playback."
        field={{
          id: "audio-output-device",
          label: "Speaker",
          value: catalog.outputRoutingSupported
            ? outputDeviceId
            : DEFAULT_AUDIO_DEVICE_ID,
          devices: catalog.outputDevices,
          icon: Headphones,
          description: catalog.outputRoutingSupported
            ? "Output selection is applied when the next voice response starts."
            : "This browser cannot route Web Audio to a selected speaker, so the system default is used.",
          disabled: !catalog.outputRoutingSupported || catalog.isRefreshing,
          onChange: (value) => {
            preferences.setOutputDeviceId(value);
            saveAudioOutputDeviceId(value);
          },
        }}
      />
    </div>
  );
}

type DeviceLabelPromptProps = {
  isRequesting: boolean;
  onRequest: () => void;
};

const DeviceLabelPrompt = ({
  isRequesting,
  onRequest,
}: DeviceLabelPromptProps) => (
  <div className="flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-muted/10 px-4 py-3">
    <p className={SETTINGS_DESCRIPTION_CLASS}>
      This browser is hiding device names until microphone access is granted
      once.
    </p>
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isRequesting}
      onClick={onRequest}
    >
      {isRequesting ? "Requesting…" : "Enable device names"}
    </Button>
  </div>
);

function AudioSettingsBody() {
  const preferences = useAudioPreferences();
  const catalog = useAudioDeviceCatalog();

  return (
    <div className="space-y-3">
      {!catalog.isRefreshing && catalog.looksUnlabeled && (
        <DeviceLabelPrompt
          isRequesting={catalog.isRequestingLabels}
          onRequest={() => void catalog.requestLabels()}
        />
      )}
      <AudioSettingsRows preferences={preferences} catalog={catalog} />
    </div>
  );
}

export function AudioSettingsCard() {
  const [refreshToken, setRefreshToken] = useState(0);

  return (
    <SettingsCard
      icon={Headphones}
      title="Audio devices"
      description="Choose the microphone used for dictation and the speaker used for generated voice responses."
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRefreshToken((token) => token + 1)}
        >
          <RefreshCw data-icon="inline-start" className="size-3.5" />
          Refresh
        </Button>
      }
    >
      <AudioSettingsBody key={refreshToken} />
    </SettingsCard>
  );
}
