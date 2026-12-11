import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@renkonos/ui";
import { AlertCircle, FlaskConical } from "lucide-react";
import type { EvalCapability, LlmModelDto } from "~/server/services";
import { AvailableEvalRunForm } from "./eval-run-available-form";

type EvalRunFormProps = {
  capability: EvalCapability;
  llmModels: LlmModelDto[];
  onStarted?: (runId: string) => void;
};

export const EvalRunForm = ({
  capability,
  llmModels,
  onStarted,
}: EvalRunFormProps) =>
  !capability.available ? (
    <Card className="surface-panel overflow-hidden border-border/50">
      <CardHeader className="border-b border-border/60 bg-secondary/70 pt-6">
        <CardTitle className="flex items-center gap-2 text-lg">
          <FlaskConical className="size-4 text-primary" aria-hidden />
          Start suite
        </CardTitle>
        <CardDescription>
          Eval harness is not available in this deploy.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6">
        <Alert>
          <AlertCircle className="size-4" />
          <AlertTitle>Eval scripts unavailable here</AlertTitle>
          <AlertDescription>
            Run from a checkout with{" "}
            <code className="font-mono text-xs">
              bun cli eval &lt;suite&gt;
            </code>
            .
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  ) : (
    <AvailableEvalRunForm
      capability={capability}
      llmModels={llmModels}
      onStarted={onStarted}
    />
  );
