import type { RecordedEvalSuite } from "@renkonos/core";
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertTitle,
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  RenkonSpinner,
} from "@renkonos/ui";
import { AlertCircle, Ban, FlaskConical, Play } from "lucide-react";
import { useId } from "react";
import type {
  EvalCapability,
  EvalRunnerSnapshot,
  LlmModelDto,
} from "~/server/services";
import { EvalLogPanel } from "./eval-log-panel";
import { EvalRunConfigGrid } from "./eval-run-config-grid";
import { EvalStatusBadge } from "./eval-status-badge";
import { useAvailableEvalForm } from "./use-available-eval-form";
import type { EvalRunFormApi } from "./use-eval-run-form";

const SUITES: { value: RecordedEvalSuite; label: string }[] = [
  { value: "hotpot", label: "hotpot (per-arm retrieval)" },
  { value: "hotpot-answers", label: "hotpot-answers" },
  { value: "longmemeval", label: "longmemeval" },
];

type AvailableEvalRunFormProps = {
  capability: EvalCapability;
  llmModels: LlmModelDto[];
  onStarted?: (runId: string) => void;
};

type MismatchCalloutProps = {
  form: EvalRunFormApi;
  warnings: string[];
  disabled: boolean;
  checkboxId: string;
};

const MismatchCallout = (props: MismatchCalloutProps) => (
  <props.form.Field name="forceTargetEnv">
    {(field) => (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>
          targetEnv disagrees with DATABASE_URL host shape
        </AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          {props.warnings.map((w) => (
            <p key={w} className="font-mono text-[11px]">
              {w}
            </p>
          ))}
          <div className="flex items-center gap-2 text-xs text-foreground">
            <Checkbox
              id={props.checkboxId}
              checked={field.state.value}
              disabled={props.disabled}
              onCheckedChange={(checked) =>
                field.handleChange(checked === true)
              }
            />
            <label htmlFor={props.checkboxId}>
              Force run anyway (writes EVAL_FORCE_TARGET_ENV)
            </label>
          </div>
        </AlertDescription>
      </Alert>
    )}
  </props.form.Field>
);

type LongmemevalGateCalloutProps = {
  violations: string[];
};

const LongmemevalGateCallout = ({
  violations,
}: LongmemevalGateCalloutProps) => (
  <Alert variant="destructive">
    <AlertCircle className="size-4" />
    <AlertTitle>LongMemEval validity gate</AlertTitle>
    <AlertDescription className="flex flex-col gap-2">
      {violations.map((w) => (
        <p key={w} className="font-mono text-[11px]">
          {w}
        </p>
      ))}
    </AlertDescription>
  </Alert>
);

type RunActionsProps = {
  isRunning: boolean;
  isStarting: boolean;
  isCancelPending: boolean;
  startBlocked: boolean;
  run: EvalRunnerSnapshot | null | undefined;
  onStart: () => void;
  onCancel: () => void;
};

const RunActions = (props: RunActionsProps) => (
  <div className="flex w-full flex-wrap items-center justify-between gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        disabled={props.isRunning || props.isStarting || props.startBlocked}
        onClick={props.onStart}
      >
        {props.isStarting ? (
          <RenkonSpinner data-icon="inline-start" />
        ) : (
          <Play data-icon="inline-start" aria-hidden />
        )}
        {props.isStarting ? (
          <span className="shimmer">Starting…</span>
        ) : (
          "Start suite"
        )}
      </Button>
      {props.isRunning && (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={props.isCancelPending}
          onClick={props.onCancel}
        >
          {props.isCancelPending ? (
            <RenkonSpinner data-icon="inline-start" />
          ) : (
            <Ban data-icon="inline-start" aria-hidden />
          )}
          {props.isCancelPending ? (
            <span className="shimmer">Canceling…</span>
          ) : (
            "Cancel"
          )}
        </Button>
      )}
    </div>
    {props.run && <EvalStatusBadge status={props.run.status} />}
  </div>
);

type ProdConfirmProps = {
  open: boolean;
  endpointLabel: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
};

const ProdConfirmDialog = (props: ProdConfirmProps) => (
  <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
    <AlertDialogContent size="sm">
      <AlertDialogHeader>
        <AlertDialogTitle>Run against prod label?</AlertDialogTitle>
        <AlertDialogDescription>
          targetEnv=prod only labels the recorded run. Confirm that{" "}
          <span className="font-mono">
            {props.endpointLabel ?? "DATABASE_URL"}
          </span>{" "}
          already points at the production database.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={props.onConfirm}>
          Run with prod label
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export function AvailableEvalRunForm({
  capability,
  llmModels,
  onStarted,
}: AvailableEvalRunFormProps) {
  const forceId = useId();
  const state = useAvailableEvalForm(onStarted);

  return (
    <Card className="surface-panel overflow-hidden border-border/50">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <CardHeader className="border-b border-border/60 bg-secondary/70 pt-6 max-sm:has-data-[slot=card-action]:grid-cols-1">
          <CardTitle className="flex items-center gap-2 text-lg">
            <FlaskConical className="size-4 text-primary" aria-hidden />
            Start suite
          </CardTitle>
          <CardDescription>
            Configure HotPot / LongMemEval, then run against the current
            DATABASE_URL. targetEnv is a label only.
          </CardDescription>
          {capability.dbEndpointLabel && (
            <CardAction className="max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start">
              <p className="max-w-xs truncate font-mono text-[11px] text-muted-foreground sm:text-right">
                DATABASE_URL → {capability.dbEndpointLabel}
              </p>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-6 p-6">
          <EvalRunConfigGrid
            form={state.form}
            llmModels={llmModels}
            disabled={state.isRunning}
            suiteOptions={SUITES}
            longmemevalSAvailable={capability.longmemevalSAvailable}
          />
          {state.hasMismatch && (
            <MismatchCallout
              form={state.form}
              warnings={state.warnings}
              disabled={state.isRunning}
              checkboxId={forceId}
            />
          )}
          {state.longmemevalBlocked && state.longmemevalGate && (
            <LongmemevalGateCallout
              violations={state.longmemevalGate.violations}
            />
          )}
          {state.run && state.run.status === "running" && (
            <EvalLogPanel lines={state.run.logLines} />
          )}
        </CardContent>
        <CardFooter className="border-t border-border/60 bg-secondary/40 py-4">
          <RunActions
            isRunning={state.isRunning}
            isStarting={state.isStarting}
            isCancelPending={state.isCancelPending}
            startBlocked={
              (state.hasMismatch && !state.forceTargetEnv) ||
              state.longmemevalBlocked
            }
            run={state.run}
            onStart={() => {
              if (state.targetEnv === "prod") state.setProdConfirmOpen(true);
              else state.submit(false);
            }}
            onCancel={state.cancel}
          />
        </CardFooter>
        <ProdConfirmDialog
          open={state.prodConfirmOpen}
          endpointLabel={capability.dbEndpointLabel}
          onOpenChange={state.setProdConfirmOpen}
          onConfirm={() => {
            state.setProdConfirmOpen(false);
            state.submit(true);
          }}
        />
      </form>
    </Card>
  );
}
