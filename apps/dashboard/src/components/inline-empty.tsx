import { cn, Empty, EmptyDescription, EmptyMedia } from "@renkonos/ui";
import type { ReactNode } from "react";

type InlineEmptyProps = {
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** Compact one-line empty — shadcn Empty laid out as a dense rail row. */
export const InlineEmpty = ({
  icon,
  children,
  className,
}: InlineEmptyProps) => (
  <Empty
    className={cn(
      "flex-row justify-start gap-2 border-none p-0 text-left",
      className,
    )}
  >
    {icon ? (
      <EmptyMedia variant="default" className="mb-0 size-auto shrink-0">
        {icon}
      </EmptyMedia>
    ) : null}
    <EmptyDescription className="text-xs">{children}</EmptyDescription>
  </Empty>
);
