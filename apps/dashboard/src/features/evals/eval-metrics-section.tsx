import {
  Card,
  cn,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@renkonos/ui";
import { InlineEmpty } from "~/components/inline-empty";
import type { EvalRunDto } from "~/server/services";
import { formatEvalMetricLabel, pct } from "./eval-format";

const RETRIEVAL_METRICS = [
  "recallAt2",
  "recallAt5",
  "recallAt10",
  "ndcgAt10",
  "mrr",
  "map",
] as const;

const ANSWER_METRICS = [
  "em",
  "f1",
  "judgeCorrectness",
  "faithfulness",
] as const;

const LONGMEM_METRICS = ["em", "f1", "judgeCorrectness"] as const;

/** Same head treatment as entities / other index tables. */
const HEAD_CLASS = "text-xs font-medium text-muted-foreground";
const HEADER_ROW = "border-b border-border/60 hover:bg-transparent";
const BODY_ROW = "border-b border-border/60 last:border-0 hover:bg-transparent";

type RetrievalArm = Extract<
  EvalRunDto["payload"],
  { kind: "hotpot-per-arm" }
>["arms"][number];

type AnswerArm = Extract<
  EvalRunDto["payload"],
  { kind: "longmemeval" }
>["arms"][number];

type ArmColumnHeaderProps = {
  name: string;
  status?: "scored" | "skipped" | string;
};

function ArmColumnHeader({ name, status }: ArmColumnHeaderProps) {
  const showStatus = status != null && status !== "scored";
  return (
    <span className="inline-flex whitespace-nowrap">
      {name}
      {showStatus ? (
        <span className="ml-1.5 font-normal opacity-70">· {status}</span>
      ) : null}
    </span>
  );
}

type MetricMatrixProps = {
  columns: readonly string[];
  columnStatus?: readonly (string | undefined)[];
  rows: readonly {
    key: string;
    cells: readonly (number | null)[];
  }[];
};

/**
 * Metric rows × arm columns — Card + shadcn Table, same chrome as entities.
 */
const MetricMatrix = ({ columns, columnStatus, rows }: MetricMatrixProps) => (
  <Card className="gap-0 overflow-hidden border-border/50 py-0">
    <Table>
      <TableHeader className="bg-card">
        <TableRow className={HEADER_ROW}>
          <TableHead className={cn(HEAD_CLASS, "sticky left-0 z-10 bg-card")}>
            Metric
          </TableHead>
          {columns.map((col, i) => (
            <TableHead key={col} className={cn(HEAD_CLASS, "text-right")}>
              <ArmColumnHeader name={col} status={columnStatus?.[i]} />
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.key} className={BODY_ROW}>
            <TableCell className="sticky left-0 z-10 bg-card font-medium">
              {formatEvalMetricLabel(row.key)}
            </TableCell>
            {row.cells.map((value, i) => (
              <TableCell
                key={`${row.key}-${columns[i]}`}
                className={cn("text-right text-xs tabular-nums", {
                  "text-muted-foreground": value == null,
                })}
              >
                {value == null ? "—" : pct(value)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </Card>
);

type MetricPairsProps = {
  entries: readonly { key: string; value: number }[];
};

/** Two-column metric ledger (answers) — same table chrome as the matrix. */
const MetricPairs = ({ entries }: MetricPairsProps) =>
  entries.length === 0 ? null : (
    <Card className="gap-0 overflow-hidden border-border/50 py-0">
      <Table>
        <TableHeader className="bg-card">
          <TableRow className={HEADER_ROW}>
            <TableHead className={HEAD_CLASS}>Metric</TableHead>
            <TableHead className={cn(HEAD_CLASS, "text-right")}>
              Score
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.key} className={BODY_ROW}>
              <TableCell className="font-medium">
                {formatEvalMetricLabel(entry.key)}
              </TableCell>
              <TableCell className="text-right text-xs tabular-nums">
                {pct(entry.value)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );

type HotpotPerArmMatrixProps = {
  arms: readonly RetrievalArm[];
};

function HotpotPerArmMatrix({ arms }: HotpotPerArmMatrixProps) {
  const skipped = arms.filter((arm) => arm.status !== "scored");
  return (
    <div className="flex flex-col gap-2">
      <MetricMatrix
        columns={arms.map((a) => a.arm)}
        columnStatus={arms.map((a) => a.status)}
        rows={RETRIEVAL_METRICS.map((metric) => ({
          key: metric,
          cells: arms.map((arm) =>
            arm.status === "scored" ? arm.aggregate[metric] : null,
          ),
        }))}
      />
      {skipped.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {skipped.map((arm) => (
            <li key={arm.arm}>
              {arm.arm}: {arm.reason ?? arm.status}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type LongmemevalMatrixProps = {
  arms: readonly AnswerArm[];
};

const LongmemevalMatrix = ({ arms }: LongmemevalMatrixProps) => (
  <MetricMatrix
    columns={arms.map((a) => a.arm)}
    rows={LONGMEM_METRICS.map((metric) => ({
      key: metric,
      cells: arms.map((arm) => arm.aggregate[metric]),
    }))}
  />
);

type MetricsSectionProps = { run: EvalRunDto };

export function MetricsSection({ run }: MetricsSectionProps) {
  const { payload } = run;
  switch (payload.kind) {
    case "hotpot-per-arm":
      return <HotpotPerArmMatrix arms={payload.arms} />;
    case "hotpot-answers":
      return (
        <MetricPairs
          entries={ANSWER_METRICS.flatMap((metric) => {
            const value = payload.aggregate[metric];
            return value === undefined ? [] : [{ key: metric, value }];
          })}
        />
      );
    case "longmemeval":
      return <LongmemevalMatrix arms={payload.arms} />;
    case "eval-terminal":
      return (
        <InlineEmpty>
          No metrics — run {payload.outcome}
          {payload.errorMessage ? ` (${payload.errorMessage})` : ""}. See Logs
          for the persisted tail.
        </InlineEmpty>
      );
  }
}
