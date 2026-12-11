import { match } from "@onrails/pattern";
import type { WorkspaceDrift } from "@renkonos/core";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  IdChip,
  MetaLabel,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { ArrowRightLeft, Box, Plus } from "lucide-react";
import { absoluteLong, relativeShort } from "~/lib/dates";
import { useAppState } from "~/providers/app-state";

// Sourced from the shared workspace-drift query so the feed and the
// `workspace_drift` tool render the same rows.
type RecentEntity = WorkspaceDrift["entities"]["items"][number];
type RecentRelation = WorkspaceDrift["relations"]["items"][number];

type ActivityEntry =
  | { kind: "entity"; at: string; entity: RecentEntity }
  | { kind: "relation"; at: string; relation: RecentRelation };

type DashboardActivityFeedProps = {
  entities: RecentEntity[];
  relations: RecentRelation[];
};

const mergeActivity = (
  entities: RecentEntity[],
  relations: RecentRelation[],
): ActivityEntry[] => {
  const entries: ActivityEntry[] = [
    ...entities.map(
      (entity): ActivityEntry => ({
        kind: "entity",
        at: entity.createdAt,
        entity,
      }),
    ),
    ...relations.map(
      (relation): ActivityEntry => ({
        kind: "relation",
        at: relation.createdAt,
        relation,
      }),
    ),
  ];
  return entries
    .filter((e) => e.at.length > 0)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 8);
};

type ActivityGroup = { label: string; entries: ActivityEntry[] };

const dayLabel = (iso: string): string => {
  const date = new Date(iso);
  const now = new Date();
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round(
    (startOfDay(now) - startOfDay(date)) / 86_400_000,
  );
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
};

// Activity entries arrive pre-sorted desc, so same-day entries are always
// adjacent — a single linear pass is enough to bucket them.
const groupByDay = (entries: ActivityEntry[]): ActivityGroup[] => {
  const groups: ActivityGroup[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.at);
    const last = groups.at(-1);
    if (last?.label === label) {
      last.entries.push(entry);
    } else {
      groups.push({ label, entries: [entry] });
    }
  }
  return groups;
};

export function DashboardActivityFeed({
  entities,
  relations,
}: DashboardActivityFeedProps) {
  const { workspaceId } = useAppState();
  const activity = mergeActivity(entities, relations);

  return (
    <Card className="surface-panel">
      <CardHeader className="border-b border-border/60">
        <CardTitle className="font-display text-xl font-medium">
          Recent activity
        </CardTitle>
        <CardDescription>
          Latest entities and relations recorded in this workspace.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {activity.length === 0 ? (
          <Empty className="py-10 border-none">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plus aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No graph activity yet</EmptyTitle>
              <EmptyDescription>
                Ingest an artifact or run extraction to populate entities and
                relations.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={
                  <Link to="/w/$workspaceId/ingestion" params={{ workspaceId }}>
                    Add sources
                  </Link>
                }
              />
            </EmptyContent>
          </Empty>
        ) : (
          <div className="divide-y divide-border/60">
            {groupByDay(activity).map((group) => (
              <div key={group.label}>
                <div className="flex items-center gap-3 px-6 py-2">
                  <MetaLabel as="span">{group.label}</MetaLabel>
                  <span className="h-px flex-1 bg-border/60" aria-hidden />
                </div>
                <ul className="divide-y divide-border/60">
                  {group.entries.map((entry) => (
                    <li
                      key={`${entry.kind}-${entry.kind === "entity" ? entry.entity.id : entry.relation.id}`}
                    >
                      <ActivityRow entry={entry} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type ActivityRowProps = {
  entry: ActivityEntry;
};

function ActivityRow({ entry }: ActivityRowProps) {
  return match(entry)
    .with({ kind: "entity" }, ({ at, entity }) => (
      <EntityActivityRow at={at} entity={entity} />
    ))
    .with({ kind: "relation" }, ({ at, relation }) => (
      <RelationActivityRow at={at} relation={relation} />
    ))
    .exhaustive();
}

type EntityActivityRowProps = {
  at: string;
  entity: RecentEntity;
};

function EntityActivityRow({ at, entity }: EntityActivityRowProps) {
  const { workspaceId } = useAppState();
  const timeLabel = relativeShort(at);
  const timeTitle = absoluteLong(at);
  return (
    <div className="flex items-start gap-4 px-6 py-4 transition-colors hover:bg-secondary/50">
      <div
        className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-sm border border-border/60 bg-secondary text-primary"
        aria-hidden
      >
        <Box className="size-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium text-foreground">{entity.name}</span>
          <MetaLabel>entity · {entity.type}</MetaLabel>
        </div>
        <IdChip>{entity.id.slice(0, 8)}</IdChip>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <time
          className="font-mono text-[11px] text-muted-foreground"
          dateTime={at}
          title={timeTitle}
          suppressHydrationWarning
        >
          {timeLabel}
        </time>
        <Button
          variant="ghost"
          size="xs"
          nativeButton={false}
          className="h-7 px-2 text-xs"
          render={
            <Link
              to="/w/$workspaceId/entities"
              params={{ workspaceId }}
              search={{ entity: entity.id }}
              aria-label={`Open ${entity.name}`}
            >
              Open
            </Link>
          }
        />
      </div>
    </div>
  );
}

type RelationActivityRowProps = {
  at: string;
  relation: RecentRelation;
};

function RelationActivityRow({ at, relation }: RelationActivityRowProps) {
  const timeLabel = relativeShort(at);
  const timeTitle = absoluteLong(at);
  const fromLabel = relation.fromName || relation.fromId.slice(0, 8);
  const toLabel = relation.toName || relation.toId.slice(0, 8);

  return (
    <div className="flex items-start gap-4 px-6 py-4 transition-colors hover:bg-secondary/50">
      <div
        className={cn(
          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-sm border border-border/60 bg-secondary",
          "text-status-active",
        )}
        aria-hidden
      >
        <ArrowRightLeft className="size-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm text-foreground">
            <span className="font-medium">{fromLabel}</span>
            <span className="mx-1.5 text-muted-foreground">→</span>
            <span className="font-medium">{toLabel}</span>
          </span>
          <MetaLabel>relation · {relation.type}</MetaLabel>
        </div>
      </div>
      <time
        className="shrink-0 font-mono text-[11px] text-muted-foreground"
        dateTime={at}
        title={timeTitle}
        suppressHydrationWarning
      >
        {timeLabel}
      </time>
    </div>
  );
}
