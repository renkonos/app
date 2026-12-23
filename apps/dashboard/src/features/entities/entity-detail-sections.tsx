import { Badge, MetaLabel } from "@renkonos/ui";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type * as React from "react";
import { CopyIdRow } from "~/components/copy-id-row";
import { useViewer } from "~/hooks/use-viewer";
import { absoluteLong, relativeShort } from "~/lib/dates";
import type { EntityDetailShape } from "./types";

export type EntityRelation = NonNullable<
  EntityDetailShape["relations"]
>[number];

type IdRowProps = { id: string };

export const IdRow = ({ id }: IdRowProps) => (
  <CopyIdRow id={id} noun="entity ID" />
);

type AliasesSectionProps = { aliases: string[] };

export const AliasesSection = ({ aliases }: AliasesSectionProps) => (
  <section className="space-y-2" aria-label="Aliases">
    <SectionHeading>Aliases</SectionHeading>
    <ul className="flex flex-wrap gap-1.5">
      {aliases.map((alias) => (
        <li key={alias}>
          <Badge
            variant="outline"
            className="border-border/60 font-mono text-xs font-normal text-foreground"
          >
            {alias}
          </Badge>
        </li>
      ))}
    </ul>
  </section>
);

type DatesSectionProps = {
  createdAt?: string | null;
  updatedAt?: string | null;
};

export const DatesSection = ({ createdAt, updatedAt }: DatesSectionProps) => (
  <section className="space-y-2" aria-label="Timestamps">
    <SectionHeading>Timestamps</SectionHeading>
    <dl className="space-y-1.5">
      <DateRow label="Created" value={createdAt} />
      <DateRow label="Updated" value={updatedAt} />
    </dl>
  </section>
);

type DateRowProps = { label: string; value?: string | null };

function DateRow({ label, value }: DateRowProps) {
  const viewer = useViewer();
  return (
    <div className="flex items-center justify-between gap-3">
      <MetaLabel as="dt">{label}</MetaLabel>
      {value ? (
        <dd
          className="min-w-0 truncate text-xs text-foreground"
          title={absoluteLong(value, viewer)}
          suppressHydrationWarning
        >
          {relativeShort(value, viewer)}
        </dd>
      ) : (
        <dd className="text-xs text-muted-foreground">—</dd>
      )}
    </div>
  );
}

type RelationsSectionProps = {
  entityId: string;
  outgoing: EntityRelation[];
  incoming: EntityRelation[];
  onEntityClick: (id: string) => void;
};

export function RelationsSection({
  entityId,
  outgoing,
  incoming,
  onEntityClick,
}: RelationsSectionProps) {
  const total = outgoing.length + incoming.length;
  return (
    <section className="space-y-3" aria-label="Relations">
      <div className="flex items-center justify-between">
        <SectionHeading>Relations</SectionHeading>
        <Badge
          variant="outline"
          className="border-border/60 font-mono text-[11px] tabular-nums"
        >
          {total}
        </Badge>
      </div>

      {total === 0 ? (
        <p className="rounded-md border border-dashed border-border/50 bg-muted/20 p-4 text-center text-xs italic text-muted-foreground">
          No relations recorded for this entity yet.
        </p>
      ) : (
        <div className="space-y-3">
          {outgoing.length > 0 && (
            <DirectionalGroup
              label="Outgoing"
              entityId={entityId}
              relations={outgoing}
              direction="outgoing"
              onEntityClick={onEntityClick}
            />
          )}
          {incoming.length > 0 && (
            <DirectionalGroup
              label="Incoming"
              entityId={entityId}
              relations={incoming}
              direction="incoming"
              onEntityClick={onEntityClick}
            />
          )}
        </div>
      )}
    </section>
  );
}

type DirectionalGroupProps = {
  label: string;
  entityId: string;
  relations: EntityRelation[];
  direction: "outgoing" | "incoming";
  onEntityClick: (id: string) => void;
};

function DirectionalGroup({
  label,
  entityId,
  relations,
  direction,
  onEntityClick,
}: DirectionalGroupProps) {
  const Arrow = direction === "outgoing" ? ArrowRight : ArrowLeft;
  return (
    <div className="space-y-1.5">
      <MetaLabel className="flex items-center gap-1.5">
        <Arrow className="size-3" aria-hidden />
        {label}
      </MetaLabel>
      <ul className="space-y-1.5">
        {relations.map((rel) => (
          <li key={rel.id}>
            <button
              type="button"
              onClick={() =>
                onEntityClick(rel.fromId === entityId ? rel.toId : rel.fromId)
              }
              className="group flex w-full items-center justify-between gap-2 rounded-md border border-border/60 bg-secondary/75 px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              aria-label={`Open related entity: ${rel.targetName}`}
            >
              <span className="truncate text-xs font-medium transition-colors group-hover:text-primary">
                {rel.targetName}
              </span>
              <Badge
                variant="outline"
                className="shrink-0 border-border/60 font-mono text-[11px]"
              >
                {rel.type}
              </Badge>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type MetadataSectionProps = {
  metadata: EntityDetailShape["metadata"];
};

export const MetadataSection = ({ metadata }: MetadataSectionProps) => (
  <section className="space-y-2" aria-label="Metadata">
    <SectionHeading>Metadata</SectionHeading>
    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-border/40 bg-muted/30 p-3 font-mono text-xs leading-relaxed">
      {JSON.stringify(metadata, null, 2)}
    </pre>
  </section>
);

type SectionHeadingProps = {
  children: React.ReactNode;
};

function SectionHeading({ children }: SectionHeadingProps) {
  return <MetaLabel as="h4">{children}</MetaLabel>;
}
