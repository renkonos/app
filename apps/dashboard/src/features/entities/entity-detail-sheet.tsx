import { Sheet, SheetContent } from "@renkonos/ui";
import { EntityDetailBody } from "./entity-detail-body";
import { EntityDetailFallback } from "./entity-detail-fallback";
import type { EntityDetailShape } from "./types";

type EntityDetailSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPending: boolean;
  isError: boolean;
  entity: EntityDetailShape | null | undefined;
  onEntityClick: (id: string) => void;
};

const SheetBody = ({
  isPending,
  isError,
  entity,
  onEntityClick,
}: Omit<EntityDetailSheetProps, "open" | "onOpenChange">) => {
  if (isPending) return <EntityDetailFallback state="loading" />;
  if (isError) return <EntityDetailFallback state="error" />;
  if (!entity) return <EntityDetailFallback state="missing" />;
  return <EntityDetailBody entity={entity} onEntityClick={onEntityClick} />;
};

export const EntityDetailSheet = ({
  open,
  onOpenChange,
  isPending,
  isError,
  entity,
  onEntityClick,
}: EntityDetailSheetProps) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    {/* Matches the graph's node sheet — same content class, same width. */}
    <SheetContent
      side="right"
      className="w-full gap-0 border-l border-border/50 bg-background/95 backdrop-blur-xl sm:max-w-[540px]"
    >
      <SheetBody
        isPending={isPending}
        isError={isError}
        entity={entity}
        onEntityClick={onEntityClick}
      />
    </SheetContent>
  </Sheet>
);
