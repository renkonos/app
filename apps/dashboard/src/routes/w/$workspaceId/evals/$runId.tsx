import {
  createFileRoute,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import { z } from "zod";
import {
  type EvalDetailSearch,
  type EvalDetailTab,
  EvalRunDetailPage,
} from "~/features/evals/eval-run-detail-page";
import {
  compareEvalRuns,
  getEvalRun,
  getEvalRunProgress,
  listEvalRuns,
} from "~/server/services";

const DetailSearchSchema = z.object({
  tab: z.enum(["summary", "logs", "annotations", "compare"]).optional(),
  baseline: z.uuid().optional(),
});

export const Route = createFileRoute("/w/$workspaceId/evals/$runId")({
  validateSearch: (search): EvalDetailSearch => {
    const parsed = DetailSearchSchema.parse(search);
    return {
      tab: parsed.tab as EvalDetailTab | undefined,
      baseline: parsed.baseline,
    };
  },
  loaderDeps: ({ search }) => ({
    baseline: search.baseline,
  }),
  loader: async ({ params, deps }) => {
    const runId = params.runId;
    const [recorded, live, peers] = await Promise.all([
      getEvalRun({ data: { id: runId } }),
      getEvalRunProgress({ data: { id: runId } }),
      listEvalRuns({ data: { limit: 40 } }),
    ]);
    const comparison =
      deps.baseline && recorded
        ? await compareEvalRuns({
            data: {
              baselineId: deps.baseline,
              candidateId: runId,
            },
          })
        : null;
    return { recorded, live, peers, comparison };
  },
  component: EvalDetailRoute,
});

function EvalDetailRoute() {
  const { recorded, peers, comparison } = Route.useLoaderData();
  const search = Route.useSearch();
  const { workspaceId, runId } = useParams({ from: Route.id });
  const navigate = useNavigate({ from: Route.fullPath });

  return (
    <EvalRunDetailPage
      workspaceId={workspaceId}
      runId={runId}
      recorded={recorded}
      peers={peers}
      comparison={comparison}
      search={search}
      onSearchChange={(next) =>
        navigate({
          search: next,
          replace: true,
        })
      }
    />
  );
}
