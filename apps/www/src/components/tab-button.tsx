import tw from "@styled-cva/react";
import type { ReactNode } from "react";

type TabButtonProps = {
  active: boolean;
  onSelect: () => void;
  title?: string;
  children: ReactNode;
};

const Tab = tw.button(
  [
    "-mb-px inline-flex h-10 shrink-0 items-center gap-1.5 border-b",
    "px-2.5 font-mono text-[11px] transition-colors",
  ],
  {
    variants: {
      $active: {
        true: "border-foreground text-foreground",
        false: "border-transparent text-muted-foreground hover:text-foreground",
      },
    },
  },
);

/** A quiet tab: ink underline when active, a full-height hit area always. */
export const TabButton = ({
  active,
  onSelect,
  title,
  children,
}: TabButtonProps) => (
  <Tab
    type="button"
    title={title}
    onClick={onSelect}
    aria-pressed={active}
    $active={active}
  >
    {children}
  </Tab>
);
