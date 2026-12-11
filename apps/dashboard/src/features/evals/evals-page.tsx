import {
  MetaLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import { PageHeader } from "~/layout/page-header";
import type {
  EvalCapability,
  EvalRunDto,
  EvalRunnerSnapshot,
  LlmModelDto,
} from "~/server/services";
import { EvalRunForm } from "./eval-run-form";
import { EvalRunsList } from "./eval-runs-list";
import { useEvalRunProgress } from "./use-eval-run";

export type EvalsSearch = {
  suite?: "hotpot" | "hotpot-answers" | "longmemeval";
};

type EvalsPageProps = {
  workspaceId: string;
  runs: EvalRunDto[];
  search: EvalsSearch;
  capability: EvalCapability;
  llmModels: LlmModelDto[];
  onSearchChange: (next: EvalsSearch) => void;
  onStarted: (runId: string) => void;
};

const SUITE_OPTIONS = [
  { value: "all", label: "All suites" },
  { value: "hotpot", label: "hotpot" },
  { value: "hotpot-answers", label: "hotpot-answers" },
  { value: "longmemeval", label: "longmemeval" },
] as const;

const toLivePin = (run: EvalRunnerSnapshot | null | undefined) =>
  !run
    ? null
    : {
        id: run.id,
        suite: run.suite,
        targetEnv: run.targetEnv,
        status: run.status,
        startedAt: run.startedAt,
      };

export function EvalsPage({
  workspaceId,
  runs,
  search,
  capability,
  llmModels,
  onSearchChange,
  onStarted,
}: EvalsPageProps) {
  const suiteValue = search.suite ?? "all";
  const live = toLivePin(useEvalRunProgress(undefined, true).data);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Evals"
        description="Start HotPot / LongMemEval suites and inspect recorded runs. targetEnv is a label only — it does not switch databases."
      >
        <Select
          value={suiteValue}
          onValueChange={(value) =>
            onSearchChange({
              suite:
                value === "all" ? undefined : (value as EvalsSearch["suite"]),
            })
          }
        >
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUITE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PageHeader>

      <EvalRunForm
        capability={capability}
        llmModels={llmModels}
        onStarted={onStarted}
      />

      <div className="flex flex-col gap-4">
        <MetaLabel as="h2">Recent runs</MetaLabel>
        <EvalRunsList workspaceId={workspaceId} runs={runs} live={live} />
      </div>
    </div>
  );
}
