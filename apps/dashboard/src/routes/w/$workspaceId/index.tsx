import { createFileRoute } from "@tanstack/react-router";
import { DashboardPage } from "~/features/dashboard/dashboard-page";
import {
  defaultDashboardIndexDeps,
  loadDashboardIndexWithDeps,
} from "~/features/dashboard/load-dashboard-index";

export const Route = createFileRoute("/w/$workspaceId/")({
  loader: async ({ context }) =>
    loadDashboardIndexWithDeps(defaultDashboardIndexDeps, context.workspaceId),
  component: DashboardRoute,
});

function DashboardRoute() {
  const data = Route.useLoaderData();
  return <DashboardPage data={data} />;
}
