"use client";

import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react";
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "../../components/segmented-control";
import type { ColorMode } from "./color-mode";

type ColorModeSegmentedControlProps = {
  value: ColorMode;
  supportsLight: boolean;
  onChange: (mode: ColorMode) => void;
  showLabels?: boolean;
  disabled?: boolean;
  className?: string;
};

type ColorModeOption = {
  value: ColorMode;
  label: string;
  icon: LucideIcon;
};

const COLOR_MODE_OPTIONS: readonly ColorModeOption[] = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
];

const withLightAvailability = (
  supportsLight: boolean,
): readonly SegmentedControlOption<ColorMode>[] =>
  COLOR_MODE_OPTIONS.map((option) =>
    option.value === "light" && !supportsLight
      ? { ...option, disabled: true, disabledHint: `${option.label} · N/A` }
      : option,
  );

export const ColorModeSegmentedControl = ({
  value,
  supportsLight,
  onChange,
  showLabels,
  disabled,
  className,
}: ColorModeSegmentedControlProps) => (
  <SegmentedControl
    label="Color mode"
    value={value}
    options={withLightAvailability(supportsLight)}
    onChange={onChange}
    showLabels={showLabels}
    disabled={disabled}
    className={className}
  />
);
