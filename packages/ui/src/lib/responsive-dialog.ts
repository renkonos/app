/**
 * Responsive modal surface: a centred dialog from `sm` up, a bottom drawer
 * below it. Both cap their height and scroll inside, so tall content (icon
 * grids, long forms) can never stretch the surface past the viewport.
 *
 * Variant classes come after the base ones in Tailwind's output, so the
 * `max-sm:` overrides win over a caller's unprefixed `max-w-*`.
 */
export const RESPONSIVE_DIALOG_SURFACE = [
  "max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain",
  "max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0",
  "max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0",
  "max-sm:max-h-[90dvh] max-sm:rounded-b-none max-sm:rounded-t-2xl",
  "max-sm:pt-8 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]",
  "max-sm:duration-200 max-sm:data-open:zoom-in-100 max-sm:data-closed:zoom-out-100",
  "max-sm:data-open:slide-in-from-bottom max-sm:data-closed:slide-out-to-bottom",
].join(" ");

/**
 * Drawer-mode grab bar. Sticky so it stays pinned while the drawer scrolls.
 * Sticky offsets are measured inside the surface padding, hence the negative
 * `top`/`bottom` that mirror it. The bar fills the drawer's top padding
 * (-mt-8) and swallows the grid gap (-mb-6), so content starts where it
 * would without it.
 */
export const DRAWER_GRAB_BAR = [
  "sticky -top-8 z-10 -mx-6 -mt-8 -mb-6 flex h-8 shrink-0 items-center justify-center",
  "bg-background sm:hidden",
  "before:h-1 before:w-10 before:rounded-full before:bg-muted-foreground/30",
].join(" ");

/** Bottom padding of the surface, mirrored by the sticky footer's bleed. */
const SURFACE_PB = "pb-6 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]";

/**
 * Footer pinned to the bottom of a scrolling dialog/drawer. Bleeds over the
 * surface padding so scrolled content never shows beneath it.
 */
export const STICKY_DIALOG_FOOTER = [
  "sticky -bottom-6 z-10 -mx-6 -mb-6",
  "max-sm:bottom-[calc(-1*max(1.5rem,env(safe-area-inset-bottom)))]",
  "max-sm:mb-[calc(-1*max(1.5rem,env(safe-area-inset-bottom)))]",
  "border-t border-border/60 bg-background px-6 pt-4",
  SURFACE_PB,
].join(" ");
