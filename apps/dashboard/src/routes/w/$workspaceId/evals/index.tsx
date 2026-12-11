import {
  createFileRoute,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import { z } from "zod";
import { EvalsPage, type EvalsSearch } from "~/features/evals/evals-page";
import {
  getEvalRunCapability,
  listEvalRuns,
  listLlmModels,
} from "~/server/services";

const EvalsSearchSchema = z.object({
  suite: z.enum(["hotpot", "hotpot-answers", "longmemeval"]).optional(),
});

export const Route = createFileRoute("/w/$workspaceId/evals/")({
  validateSearch: (search): EvalsSearch => EvalsSearchSchema.parse(search),
  loaderDeps: ({ search }) => ({
    suite: search.suite,
  }),
  loader: async ({ deps }) => {
    const [runs, capability, llmModels] = await Promise.all([
      listEvalRuns({
        data: { suite: deps.suite, limit: 40 },
      }),
      getEvalRunCapability(),
      listLlmModels({ data: {} }),
    ]);
    return { runs, capability, llmModels };
  },
  component: EvalsIndexRoute,
});

function EvalsIndexRoute() {
  const { runs, capability, llmModels } = Route.useLoaderData();
  const search = Route.useSearch();
  const { workspaceId } = useParams({ from: "/w/$workspaceId/evals/" });
  const navigate = useNavigate({ from: Route.fullPath });

  return (
    <EvalsPage
      workspaceId={workspaceId}
      runs={runs}
      search={search}
      capability={capability}
      llmModels={llmModels}
      onSearchChange={(next) =>
        navigate({
          search: next,
          replace: true,
        })
      }
      onStarted={(runId) =>
        navigate({
          to: "/w/$workspaceId/evals/$runId",
          params: { workspaceId, runId },
        })
      }
    />
  );
}
