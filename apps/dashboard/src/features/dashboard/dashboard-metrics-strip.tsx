import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ChunkIcon,
  EmbeddingIcon,
  EntitiesIcon,
  MetaLabel,
  RelationIcon,
  SourcesIcon,
} from "@renkonos/ui";
import { HardDrive } from "lucide-react";
import type { ReactNode } from "react";
import { formatBytes } from "~/lib/format-bytes";
import type { DashboardIndexData } from "./load-dashboard-index";

type DashboardStats = NonNullable<DashboardIndexData["stats"]>;

type DashboardMetricsStripProps = {
  stats: DashboardStats;
};

type MetricItem = {
  label: string;
  value: string;
  hint: string;
  icon: ReactNode;
};

export function DashboardMetricsList({ stats }: DashboardMetricsStripProps) {
  const metrics: MetricItem[] = [
    {
      label: "Artifacts",
      value: stats.artifacts.toString(),
      hint: "Indexed sources",
      icon: (
        <SourcesIcon className="size-3.5 text-muted-foreground" aria-hidden />
      ),
    },
    {
      label: "Chunks",
      value: stats.chunks.toString(),
      hint: "Text segments",
      icon: (
        <ChunkIcon className="size-3.5 text-muted-foreground" aria-hidden />
      ),
    },
    {
      label: "Embeddings",
      value: stats.embeddings.toString(),
      hint: "Vector rows",
      icon: (
        <EmbeddingIcon className="size-3.5 text-muted-foreground" aria-hidden />
      ),
    },
    {
      label: "Entities",
      value: stats.entities.toString(),
      hint: "Graph nodes",
      icon: (
        <EntitiesIcon className="size-3.5 text-muted-foreground" aria-hidden />
      ),
    },
    {
      label: "Relations",
      value: stats.relations.toString(),
      hint: "Graph edges",
      icon: (
        <RelationIcon className="size-3.5 text-muted-foreground" aria-hidden />
      ),
    },
    {
      label: "Database",
      value: formatBytes(stats.databaseSizeBytes),
      hint: "On-disk (all workspaces)",
      icon: (
        <HardDrive className="size-3.5 text-muted-foreground" aria-hidden />
      ),
    },
  ];

  return (
    <dl className="divide-y divide-border/60">
      {metrics.map((m) => (
        <div
          key={m.label}
          className="flex items-center justify-between gap-4 px-4 py-2.5"
        >
          <dt className="flex flex-col gap-0.5">
            <span className="flex items-center gap-2">
              {m.icon}
              <MetaLabel as="span">{m.label}</MetaLabel>
            </span>
            <span className="pl-[1.375rem] text-xs text-muted-foreground">
              {m.hint}
            </span>
          </dt>
          <dd className="font-display text-lg font-medium tabular-nums tracking-tight">
            {m.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export const DashboardMetricsStrip = ({
  stats,
}: DashboardMetricsStripProps) => (
  <Card className="surface-panel">
    <CardHeader>
      <CardTitle className="font-display text-lg font-medium">
        Index summary
      </CardTitle>
    </CardHeader>
    <CardContent className="p-0">
      <DashboardMetricsList stats={stats} />
    </CardContent>
  </Card>
);
