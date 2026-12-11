import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  cn,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@renkonos/ui";
import type { EvalComparisonDto } from "~/server/services";
import { formatEvalMetricLabel, pct } from "./eval-format";

type DeltaRowProps = {
  metric: string;
  baseline: number;
  candidate: number;
  delta: number;
};

type ComparisonPanelProps = {
  comparison: EvalComparisonDto;
  baselineLabel: string;
  candidateLabel: string;
};

type MetricTableProps = {
  metrics: DeltaRowProps[];
};

/** Same head treatment as entities / eval metrics matrix. */
const HEAD_CLASS = "text-xs font-medium text-muted-foreground";
const HEADER_ROW = "border-b border-border/60 hover:bg-transparent";
const BODY_ROW = "border-b border-border/60 last:border-0 hover:bg-transparent";

function DeltaRow({ metric, baseline, candidate, delta }: DeltaRowProps) {
  const sign = delta >= 0 ? "+" : "";
  return (
    <TableRow className={BODY_ROW}>
      <TableCell className="font-medium">
        {formatEvalMetricLabel(metric)}
      </TableCell>
      <TableCell className="text-xs tabular-nums">{pct(baseline)}</TableCell>
      <TableCell className="text-xs tabular-nums">{pct(candidate)}</TableCell>
      <TableCell
        className={cn("text-xs tabular-nums", {
          "text-muted-foreground": Math.abs(delta) < 0.005,
          "text-status-healthy": Math.abs(delta) >= 0.005 && delta > 0,
          "text-destructive": Math.abs(delta) >= 0.005 && delta < 0,
        })}
      >
        {sign}
        {pct(delta)}
      </TableCell>
    </TableRow>
  );
}

export const MetricTable = ({ metrics }: MetricTableProps) => (
  <Card className="gap-0 overflow-hidden border-border/50 py-0">
    <Table>
      <TableHeader className="bg-card">
        <TableRow className={HEADER_ROW}>
          <TableHead className={HEAD_CLASS}>Metric</TableHead>
          <TableHead className={HEAD_CLASS}>Base</TableHead>
          <TableHead className={HEAD_CLASS}>Cand</TableHead>
          <TableHead className={HEAD_CLASS}>Δ</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {metrics.map((m) => (
          <DeltaRow key={m.metric} {...m} />
        ))}
      </TableBody>
    </Table>
  </Card>
);

export const ComparisonPanel = ({
  comparison,
  baselineLabel,
  candidateLabel,
}: ComparisonPanelProps) => (
  <div className="flex flex-col gap-4">
    <div className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
      <p>baseline: {baselineLabel}</p>
      <p>candidate: {candidateLabel}</p>
    </div>
    {comparison.mismatches.length > 0 && (
      <Alert>
        <AlertTitle>
          Setup differs — deltas may not be apples-to-apples
        </AlertTitle>
        <AlertDescription className="flex flex-col gap-1">
          {comparison.mismatches.map((m) => (
            <p key={m} className="font-mono text-[11px]">
              {m}
            </p>
          ))}
        </AlertDescription>
      </Alert>
    )}
    {comparison.metrics && <MetricTable metrics={comparison.metrics} />}
    {comparison.arms?.map((arm) =>
      arm.metrics ? (
        <div key={arm.arm} className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">
            {arm.arm}
          </h3>
          <MetricTable metrics={arm.metrics} />
        </div>
      ) : (
        <p key={arm.arm} className="text-xs text-muted-foreground">
          {arm.arm}: baseline={arm.baselineStatus} candidate=
          {arm.candidateStatus} — skipped
        </p>
      ),
    )}
  </div>
);
