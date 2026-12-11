import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Network } from "lucide-react";
import { GraphEmptyContent } from "~/components/graph-empty-content";
import { useAppState } from "~/providers/app-state";
import { StatusItem } from "./status-item";

type DashboardGraphPanelProps = {
  entityCount: number;
  relationCount: number;
};

export function DashboardGraphSummary({
  entityCount,
  relationCount,
}: DashboardGraphPanelProps) {
  const { workspaceId } = useAppState();
  const hasGraph = entityCount > 0 || relationCount > 0;

  return !hasGraph ? (
    <Empty className="border-none px-4 py-4">
      <GraphEmptyContent
        titleClassName="text-sm"
        action={
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            className="gap-2"
            render={
              <Link to="/w/$workspaceId/ingestion" params={{ workspaceId }}>
                Add sources
              </Link>
            }
          />
        }
      />
    </Empty>
  ) : (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-xs text-muted-foreground">
        {entityCount} entities and {relationCount} relations in this workspace.
      </p>
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        className="w-fit gap-2"
        render={
          <Link to="/w/$workspaceId/graph" params={{ workspaceId }}>
            <Network className="size-4" aria-hidden />
            Open graph
          </Link>
        }
      />
    </div>
  );
}

export function DashboardGraphPanel({
  entityCount,
  relationCount,
}: DashboardGraphPanelProps) {
  const hasGraph = entityCount > 0 || relationCount > 0;

  return (
    <Card className="surface-panel overflow-hidden">
      <CardHeader className="border-b border-border/60">
        <CardTitle className="font-display text-lg font-medium">
          Graph
        </CardTitle>
        <CardDescription>
          {hasGraph
            ? `${entityCount} entities and ${relationCount} relations in this workspace.`
            : "No entities or relations yet."}
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <DashboardGraphSummary
          entityCount={entityCount}
          relationCount={relationCount}
        />
      </CardContent>
    </Card>
  );
}

export const DashboardServicesList = () => (
  <div className="divide-y divide-border/70">
    <div className="px-4 py-2.5">
      <StatusItem label="Vector database" status="online" />
    </div>
    <div className="px-4 py-2.5">
      <StatusItem label="Graph store" status="online" />
    </div>
    <div className="px-4 py-2.5">
      <StatusItem label="MCP server" status="online" />
    </div>
    <div className="px-4 py-2.5">
      <StatusItem label="Inference" status="online" />
    </div>
  </div>
);

// Statuses are hardcoded "online" — no live health-check wiring exists yet.
// Follow-up: source these from real service reachability checks.
export const DashboardServicesStatus = () => (
  <Card className="surface-panel">
    <CardHeader>
      <CardTitle className="font-display text-lg font-medium">
        Services
      </CardTitle>
      <CardDescription>Local infrastructure reachability.</CardDescription>
    </CardHeader>
    <CardContent className="p-0">
      <DashboardServicesList />
    </CardContent>
  </Card>
);
