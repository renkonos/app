import type { PodcastLengthPreset } from "@renkonos/core";

/**
 * Turn counts each length preset asks the model for. Users pick a relative
 * length (the same Shorter/Default/Longer control NotebookLM ships); turns
 * are an implementation detail of the script schema and never reach the UI.
 *
 * Calibration: at typical turn length these land near ~5 / ~10 / ~20 minutes
 * of audio, matching the durations NotebookLM's presets produce. `shorter`
 * stays clear of `podcastScriptSchema`'s `.min(4)`.
 */
export const TURN_COUNTS: Record<PodcastLengthPreset, number> = {
  shorter: 6,
  default: 12,
  longer: 24,
};

export const DEFAULT_LENGTH_PRESET: PodcastLengthPreset = "default";

export const turnCountFor = (preset: PodcastLengthPreset): number =>
  TURN_COUNTS[preset];
