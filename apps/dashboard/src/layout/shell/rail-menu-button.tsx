import { SidebarMenuButton } from "@renkonos/ui";
import tw from "@styled-cva/react";

/**
 * Full-width rail item with a 3px maple-seal leading position edge.
 * Uses `px-4` expanded and `size-12!` (3rem) collapsed so the 16px icon stays
 * at the exact same x-coordinate across collapse/expand transitions.
 */
export const RailMenuButton = tw(
  SidebarMenuButton,
  `
  relative h-10 rounded-none px-4
  before:pointer-events-none before:absolute before:inset-y-1.5 before:left-0
  before:w-[3px] before:rounded-r-full data-active:before:bg-maple-seal
  group-data-[collapsible=icon]:size-12!
  group-data-[collapsible=icon]:justify-center
  group-data-[collapsible=icon]:[&>span]:sr-only
`,
);
