import type { PodcastLengthPreset } from "@renkonos/core";
import { Button, Label, RenkonSpinner, Textarea } from "@renkonos/ui";
import { AudioLines } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { EnumToggleGroup } from "~/components/enum-toggle-group";
import { LENGTH_OPTIONS } from "~/lib/podcast-length-options";

export type AudioOverviewSubmit = {
  focus: string | undefined;
  lengthPreset: PodcastLengthPreset;
};

type AudioOverviewFormProps = {
  disabled: boolean;
  pending: boolean;
  onSubmit: (values: AudioOverviewSubmit) => void;
};

export function AudioOverviewForm({
  disabled,
  pending,
  onSubmit,
}: AudioOverviewFormProps) {
  const focusId = useId();
  const lengthId = useId();
  const [focus, setFocus] = useState("");
  const [lengthPreset, setLengthPreset] =
    useState<PodcastLengthPreset>("default");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (disabled || pending) return;
    onSubmit({ focus: focus.trim() || undefined, lengthPreset });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor={focusId}>Focus (optional)</Label>
        <Textarea
          id={focusId}
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          placeholder="What should the hosts dig into?"
          rows={3}
          maxLength={1000}
          disabled={disabled}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label id={lengthId}>Length</Label>
        <EnumToggleGroup
          aria-labelledby={lengthId}
          value={lengthPreset}
          options={LENGTH_OPTIONS}
          onChange={setLengthPreset}
        />
      </div>
      <Button type="submit" size="sm" disabled={disabled || pending}>
        {pending ? (
          <RenkonSpinner data-icon="inline-start" />
        ) : (
          <AudioLines data-icon="inline-start" aria-hidden />
        )}
        Generate Audio Overview
      </Button>
    </form>
  );
}
