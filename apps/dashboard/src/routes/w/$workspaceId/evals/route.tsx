import { createFileRoute, Outlet } from "@tanstack/react-router";
import { z } from "zod";

/**
 * Layout for /evals — list lives at the index; detail at /$runId.
 * Suite filter is validated here so both children can read it if needed.
 */
const EvalsLayoutSearchSchema = z.object({
  suite: z.enum(["hotpot", "hotpot-answers", "longmemeval"]).optional(),
});

export const Route = createFileRoute("/w/$workspaceId/evals")({
  validateSearch: (search) => EvalsLayoutSearchSchema.parse(search),
  component: EvalsLayout,
});

function EvalsLayout() {
  return <Outlet />;
}
