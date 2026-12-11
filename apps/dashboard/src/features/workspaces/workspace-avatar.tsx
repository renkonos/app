import { cn } from "@renkonos/ui";
import type { ReactNode } from "react";
import { getWorkspaceAvatarUrl } from "~/lib/avatar";

type WorkspaceIconFrameProps = {
  className?: string;
  children: ReactNode;
};

/**
 * Squircle clip frame for workspace marks (DiceBear, emoji, lucide).
 * Pass size / border / bg via `className` — shape lives here only.
 */
export const WorkspaceIconFrame = ({
  className,
  children,
}: WorkspaceIconFrameProps) => (
  <span
    className={cn(
      "flex aspect-square shrink-0 items-center justify-center overflow-hidden squircle",
      className,
    )}
    aria-hidden
  >
    {children}
  </span>
);

type WorkspaceAvatarProps = {
  id?: string;
  name?: string;
  className?: string;
};

/**
 * Seeded DiceBear `loops` mark for a workspace — used when no custom icon
 * is set. Shape comes from {@link WorkspaceIconFrame}; the img also carries
 * `.squircle` so replaced-element painting clips even when parent
 * `overflow: hidden` + radius fails (Safari / some Chromium paths).
 */
export const WorkspaceAvatar = ({
  id,
  name,
  className,
}: WorkspaceAvatarProps) => (
  <WorkspaceIconFrame className={className}>
    <img
      src={getWorkspaceAvatarUrl({ id, name })}
      alt=""
      className="size-full squircle object-cover"
      decoding="async"
    />
  </WorkspaceIconFrame>
);
