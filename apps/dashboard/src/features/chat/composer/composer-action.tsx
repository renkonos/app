import { Tooltip, TooltipContent, TooltipTrigger } from "@renkonos/ui";
import type React from "react";

export type ComposerActionProps = {
  tooltip: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  children: React.ReactElement;
};

/**
 * Tooltip wrapper for the composer's icon buttons.
 *
 * Replaces prompt-kit's `PromptInputAction`, which read `disabled` off a
 * `PromptInput` context that no longer exists now the composer is a Lexical
 * editor — calling it outside that provider throws. Buttons carry their own
 * `disabled`, so nothing was lost.
 */
export const ComposerAction = ({
  tooltip,
  side = "top",
  children,
}: ComposerActionProps) => (
  <Tooltip>
    <TooltipTrigger render={children} />
    <TooltipContent side={side}>{tooltip}</TooltipContent>
  </Tooltip>
);
