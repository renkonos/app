import {
  Badge,
  buttonVariants,
  cn,
  ScrollArea,
  Separator,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Network } from "lucide-react";
import { useAppState } from "~/providers/app-state";
import {
  AliasesSection,
  DatesSection,
  IdRow,
  MetadataSection,
  RelationsSection,
} from "./entity-detail-sections";
import type { EntityDetailShape } from "./types";

type EntityDetailBodyProps = {
  entity: EntityDetailShape;
  onEntityClick: (id: string) => void;
  docked?: boolean;
};

export function EntityDetailBody({
  entity,
  onEntityClick,
  docked = false,
}: EntityDetailBodyProps) {
  const { workspaceId } = useAppState();
  const aliases = entity.aliases ?? [];
  const relations = entity.relations ?? [];
  const outgoing = relations.filter((r) => r.fromId === entity.id);
  const incoming = relations.filter((r) => r.fromId !== entity.id);
  const hasMetadata = Object.keys(entity.metadata || {}).length > 0;

  const content = (
    <div className="flex flex-col gap-6 px-4 py-3">
      {aliases.length > 0 && <AliasesSection aliases={aliases} />}

      <DatesSection createdAt={entity.createdAt} updatedAt={entity.updatedAt} />

      <Separator className="bg-border/50" />

      <RelationsSection
        entityId={entity.id}
        outgoing={outgoing}
        incoming={incoming}
        onEntityClick={onEntityClick}
      />

      {hasMetadata && (
        <>
          <Separator className="bg-border/50" />
          <MetadataSection metadata={entity.metadata} />
        </>
      )}
    </div>
  );

  const openInGraphLink = (
    <Link
      to="/w/$workspaceId/graph"
      params={{ workspaceId }}
      search={{ focus: entity.id }}
      className={cn(buttonVariants({ variant: "default" }), "w-full")}
    >
      <Network className="size-3.5" aria-hidden />
      Open in graph
    </Link>
  );

  return docked ? (
    <div className="flex flex-col">
      <header className="flex flex-col gap-1.5 border-b border-border/50 p-4">
        <Badge
          variant="outline"
          className="self-start border-primary/30 font-mono text-[11px] uppercase tracking-widest text-primary"
        >
          {entity.type}
        </Badge>
        <h3 className="font-display text-xl font-semibold tracking-tight wrap-break-word">
          {entity.name}
        </h3>
        <IdRow id={entity.id} />
      </header>
      {content}
      <footer className="border-t border-border/50 p-3">
        {openInGraphLink}
      </footer>
    </div>
  ) : (
    <>
      <SheetHeader className="border-b border-border/50 pr-10">
        <Badge
          variant="outline"
          className="self-start border-primary/30 font-mono text-[11px] uppercase tracking-widest text-primary"
        >
          {entity.type}
        </Badge>
        <SheetTitle className="text-2xl font-display font-semibold tracking-tight wrap-break-word">
          {entity.name}
        </SheetTitle>
        <SheetDescription className="sr-only">
          Detail for entity {entity.name}
        </SheetDescription>
        <IdRow id={entity.id} />
      </SheetHeader>

      <ScrollArea className="min-h-0 flex-1">{content}</ScrollArea>

      <SheetFooter className="border-t border-border/50">
        {/* `focus` centres the graph on this entity's neighbourhood. Without
            it the link landed on the whole workspace graph, losing the
            entity the user was reading. */}
        {openInGraphLink}
      </SheetFooter>
    </>
  );
}
