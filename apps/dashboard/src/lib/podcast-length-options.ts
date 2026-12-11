import type { PodcastLengthPreset } from "@renkonos/core";

export type PodcastLengthOption = {
  value: PodcastLengthPreset;
  label: string;
};

/**
 * Relative lengths, not minutes and not turns: the model treats turn count as
 * a guide, so promising "10 minutes" would be a promise the pipeline can't
 * keep. Same three-way control NotebookLM uses.
 */
export const LENGTH_OPTIONS: readonly PodcastLengthOption[] = [
  { value: "shorter", label: "Shorter" },
  { value: "default", label: "Default" },
  { value: "longer", label: "Longer" },
];
