import { GraphIcon, SourcesIcon } from "@renkonos/ui";
import { Activity } from "lucide-react";
import { useMemo } from "react";
import { PageHeader } from "~/layout/page-header";
import { useShellView } from "~/layout/shell/workbench-views";
import { DashboardActivityFeed } from "./dashboard-activity-feed";
import {
  DashboardMetricsList,
  DashboardMetricsStrip,
} from "./dashboard-metrics-strip";
import {
  DashboardGraphPanel,
  DashboardGraphSummary,
  DashboardServicesList,
  DashboardServicesStatus,
} from "./dashboard-page-sections";
import { EntityCompositionChart } from "./entity-composition-chart";
import { ExtractionTimelineChart } from "./extraction-timeline-chart";
import type { DashboardIndexData } from "./load-dashboard-index";

type DashboardPageProps = {
  data: DashboardIndexData | undefined;
};

const EMPTY_STATS = {
  artifacts: 0,
  chunks: 0,
  embeddings: 0,
  entities: 0,
  relations: 0,
  databaseSizeBytes: 0,
};

export function DashboardPage({ data }: DashboardPageProps) {
  const stats = data?.stats ?? EMPTY_STATS;
  const recentEntities = data?.recentEntities ?? [];
  const recentRelations = data?.recentRelations ?? [];
  const shape = data?.shape ?? { entityTypes: [], entityTimeline: [] };

  const indexView = useMemo(
    () => ({
      title: "Index summary",
      icon: <SourcesIcon className="size-3.5 shrink-0" aria-hidden />,
      body: <DashboardMetricsList stats={stats} />,
    }),
    [stats],
  );

  const graphView = useMemo(
    () => ({
      title: "Graph",
      icon: <GraphIcon className="size-3.5 shrink-0" aria-hidden />,
      body: (
        <DashboardGraphSummary
          entityCount={stats.entities}
          relationCount={stats.relations}
        />
      ),
    }),
    [stats.entities, stats.relations],
  );

  const servicesView = useMemo(
    () => ({
      title: "Services",
      icon: <Activity className="size-3.5 shrink-0" aria-hidden />,
      body: <DashboardServicesList />,
    }),
    [],
  );

  useShellView("overviewIndex", indexView);
  useShellView("overviewGraph", graphView);
  useShellView("overviewServices", servicesView);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Workspace overview"
        description="What this workspace holds, how it grew, and what's running."
      />

      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <ExtractionTimelineChart timeline={shape.entityTimeline} />
          <EntityCompositionChart entityTypes={shape.entityTypes} />
        </div>
        <DashboardActivityFeed
          entities={recentEntities}
          relations={recentRelations}
        />
      </div>

      {/* Mobile fallback: workbench secondary rail hides on small viewports. */}
      <div className="flex flex-col gap-6 md:hidden">
        <DashboardMetricsStrip stats={stats} />
        <DashboardGraphPanel
          entityCount={stats.entities}
          relationCount={stats.relations}
        />
        <DashboardServicesStatus />
      </div>
    </div>
  );
}
