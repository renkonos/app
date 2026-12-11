/**
 * DiceBear Avatar Helper for RenkonOS
 * Uses DiceBear API (v10.x) to generate modern vector avatars based on a seed.
 *
 * Styles are role-split:
 * - Account → `avataaars-neutral` (flat character face for people)
 * - Workspace → `loops` (overlapping loops; quieter than rings)
 */

export type DicebearStyle =
  | "rings"
  | "loops"
  | "shapes"
  | "identicon"
  | "glass"
  | "initials"
  | "thumbs"
  | "bottts-neutral"
  | "adventurer-neutral"
  | "avataaars-neutral";

/** Seeded fallback for signed-in account chips. */
export const ACCOUNT_DICEBEAR_STYLE: DicebearStyle = "avataaars-neutral";

/** Seeded fallback when a workspace has no custom icon. */
export const WORKSPACE_DICEBEAR_STYLE: DicebearStyle = "loops";

export type UserAvatarOptions = {
  id?: string;
  email?: string;
  name?: string;
  image?: string | null;
};

export type WorkspaceAvatarOptions = {
  id?: string;
  name?: string;
};

/**
 * Returns a DiceBear SVG avatar URL for a given seed.
 */
export function getDicebearAvatarUrl(
  seed: string,
  style: DicebearStyle = ACCOUNT_DICEBEAR_STYLE,
): string {
  const cleanSeed = encodeURIComponent(seed.trim().toLowerCase());
  return `https://api.dicebear.com/10.x/${style}/svg?seed=${cleanSeed}`;
}

/**
 * Resolves the primary avatar image URL for a user object, falling back to
 * DiceBear `avataaars-neutral`.
 */
export function getUserAvatarUrl(user?: UserAvatarOptions): string {
  if (user?.image) return user.image;
  const seed = user?.email || user?.id || user?.name || "renkonos";
  return getDicebearAvatarUrl(seed, ACCOUNT_DICEBEAR_STYLE);
}

/**
 * Resolves a seeded DiceBear `loops` avatar for a workspace (fallback when no
 * custom emoji / lucide / image icon is set). Prefer `id` so renames keep the
 * same face.
 */
export function getWorkspaceAvatarUrl(
  workspace?: WorkspaceAvatarOptions,
): string {
  const seed = workspace?.id || workspace?.name || "workspace";
  return getDicebearAvatarUrl(seed, WORKSPACE_DICEBEAR_STYLE);
}
